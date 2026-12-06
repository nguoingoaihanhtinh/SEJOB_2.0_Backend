import crypto from "crypto";
import bcrypt from "bcrypt";
import * as XLSX from "xlsx";
import { supabase } from "@/config/supabase";
import { importStudentRowSchema } from "@/dtos/admin/StudentImport.dto";
import { StudentRepository } from "@/repositories/student.repository";
import userRepository from "@/repositories/user.repository";
import { BadRequestError } from "@/utils/errors";

export type ImportRowStatus = "created" | "skipped" | "failed";

export interface StudentImportResultRow {
  row: number;
  email: string;
  first_name: string;
  last_name: string;
  temporary_password: string | null;
  status: ImportRowStatus;
  reason: string;
}

export interface StudentImportResponse {
  summary: {
    totalRows: number;
    createdCount: number;
    skippedCount: number;
    failedCount: number;
  };
  results: StudentImportResultRow[];
  resultBuffer: Buffer;
  fileName: string;
}

interface RawExcelRow {
  email?: unknown;
  first_name?: unknown;
  last_name?: unknown;
  phone_number?: unknown;
  location?: unknown;
  skills?: unknown;
}

const PASSWORD_CHARSET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
const PASSWORD_LENGTH = 10;
const BCRYPT_SALT_ROUNDS = 10;

function toTrimmedString(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function generateTemporaryPassword(length: number = PASSWORD_LENGTH): string {
  const bytes = crypto.randomBytes(length);
  let password = "";
  for (let i = 0; i < length; i += 1) {
    const idx = (bytes[i] ?? 0) % PASSWORD_CHARSET.length;
    password += PASSWORD_CHARSET.charAt(idx);
  }
  return password;
}

function parseSkillsList(skillsRaw: string | undefined): string[] {
  if (!skillsRaw) return [];
  return skillsRaw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

class StudentImportService {
  private readonly studentRepo = new StudentRepository();

  /**
   * Generate a sample .xlsx template for faculty student import.
   */
  generateTemplateBuffer(): Buffer {
    const sampleRows = [
      {
        email: "22520001@gm.uit.edu.vn",
        first_name: "An",
        last_name: "Nguyen Van",
        phone_number: "0901234567",
        location: "Ho Chi Minh City",
        skills: "TypeScript, React, Node.js",
      },
      {
        email: "22520002@gm.uit.edu.vn",
        first_name: "Binh",
        last_name: "Tran Thi",
        phone_number: "0907654321",
        location: "Thu Duc City",
        skills: "Java, Spring Boot, PostgreSQL",
      },
    ];

    const worksheet = XLSX.utils.json_to_sheet(sampleRows, {
      header: ["email", "first_name", "last_name", "phone_number", "location", "skills"],
    });
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Students");

    return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
  }

  /**
   * Parse an uploaded Excel/CSV buffer, validate UIT emails, create Student accounts,
   * and return a detailed report along with a downloadable .xlsx workbook containing temporary passwords.
   */
  async importFromBuffer(fileBuffer: Buffer): Promise<StudentImportResponse> {
    const workbook = XLSX.read(fileBuffer, { type: "buffer" });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      throw new BadRequestError({ message: "Uploaded spreadsheet contains no sheets" });
    }

    const worksheet = workbook.Sheets[firstSheetName];
    if (!worksheet) {
      throw new BadRequestError({ message: "Unable to read the first sheet in the uploaded file" });
    }

    const rawRows = XLSX.utils.sheet_to_json<RawExcelRow>(worksheet, { defval: "" });
    if (rawRows.length === 0) {
      throw new BadRequestError({ message: "Uploaded spreadsheet has no data rows" });
    }

    // Batch fetch existing emails from users table to avoid N+1 queries
    const candidateEmails = Array.from(
      new Set(
        rawRows
          .map((row) => toTrimmedString(row.email).toLowerCase())
          .filter((email) => email.length > 0),
      ),
    );

    const existingEmailSet = new Set<string>();
    if (candidateEmails.length > 0) {
      const { data: existingUsers, error } = await supabase
        .from("users")
        .select("email")
        .in("email", candidateEmails);

      if (error) throw error;
      for (const user of existingUsers ?? []) {
        if (user.email) {
          existingEmailSet.add(user.email.toLowerCase());
        }
      }
    }

    const seenInFile = new Set<string>();
    const results: StudentImportResultRow[] = [];

    for (let index = 0; index < rawRows.length; index += 1) {
      const excelRowNumber = index + 2; // Row 1 is header
      const raw = rawRows[index] ?? {};

      const normalizedInput = {
        email: toTrimmedString(raw.email).toLowerCase(),
        first_name: toTrimmedString(raw.first_name),
        last_name: toTrimmedString(raw.last_name),
        phone_number: toTrimmedString(raw.phone_number) || undefined,
        location: toTrimmedString(raw.location) || undefined,
        skills: toTrimmedString(raw.skills) || undefined,
      };

      const parsed = importStudentRowSchema.safeParse(normalizedInput);
      if (!parsed.success) {
        const reason = parsed.error.issues.map((issue) => issue.message).join("; ");
        results.push({
          row: excelRowNumber,
          email: normalizedInput.email,
          first_name: normalizedInput.first_name,
          last_name: normalizedInput.last_name,
          temporary_password: null,
          status: "failed",
          reason,
        });
        continue;
      }

      const validRow = parsed.data;

      if (seenInFile.has(validRow.email)) {
        results.push({
          row: excelRowNumber,
          email: validRow.email,
          first_name: validRow.first_name,
          last_name: validRow.last_name,
          temporary_password: null,
          status: "skipped",
          reason: "Duplicate email within the uploaded file",
        });
        continue;
      }
      seenInFile.add(validRow.email);

      if (existingEmailSet.has(validRow.email)) {
        results.push({
          row: excelRowNumber,
          email: validRow.email,
          first_name: validRow.first_name,
          last_name: validRow.last_name,
          temporary_password: null,
          status: "skipped",
          reason: "Account with this email already exists",
        });
        continue;
      }

      try {
        const temporaryPassword = generateTemporaryPassword();
        const hashedPassword = await bcrypt.hash(temporaryPassword, BCRYPT_SALT_ROUNDS);

        const createdUser = await userRepository.create({
          userData: {
            email: validRow.email,
            first_name: validRow.first_name,
            last_name: validRow.last_name,
            role: "Student",
            password: hashedPassword,
            is_active: true,
          },
        });

        await this.studentRepo.create({
          studentData: {
            user_id: createdUser.user_id,
            phone_number: validRow.phone_number ?? null,
            location: validRow.location ?? null,
            skills: parseSkillsList(validRow.skills),
            open_for_opportunities: true,
          },
        });

        existingEmailSet.add(validRow.email);

        results.push({
          row: excelRowNumber,
          email: validRow.email,
          first_name: validRow.first_name,
          last_name: validRow.last_name,
          temporary_password: temporaryPassword,
          status: "created",
          reason: "Account created successfully",
        });
      } catch (err) {
        results.push({
          row: excelRowNumber,
          email: validRow.email,
          first_name: validRow.first_name,
          last_name: validRow.last_name,
          temporary_password: null,
          status: "failed",
          reason: err instanceof Error ? err.message : "Failed to create student account",
        });
      }
    }

    const createdCount = results.filter((r) => r.status === "created").length;
    const skippedCount = results.filter((r) => r.status === "skipped").length;
    const failedCount = results.filter((r) => r.status === "failed").length;

    const resultBuffer = this.buildResultWorkbook(results);
    const timestamp = new Date().toISOString().slice(0, 10);

    return {
      summary: {
        totalRows: results.length,
        createdCount,
        skippedCount,
        failedCount,
      },
      results,
      resultBuffer,
      fileName: `student-import-result-${timestamp}.xlsx`,
    };
  }

  private buildResultWorkbook(results: StudentImportResultRow[]): Buffer {
    const exportRows = results.map((item) => ({
      row: item.row,
      email: item.email,
      first_name: item.first_name,
      last_name: item.last_name,
      temporary_password: item.temporary_password ?? "",
      status: item.status,
      reason: item.reason,
    }));

    const worksheet = XLSX.utils.json_to_sheet(exportRows, {
      header: [
        "row",
        "email",
        "first_name",
        "last_name",
        "temporary_password",
        "status",
        "reason",
      ],
    });
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "ImportResult");

    return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
  }
}

export default new StudentImportService();
