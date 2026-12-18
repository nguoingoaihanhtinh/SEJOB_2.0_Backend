import crypto from "crypto";
import { Readable } from "stream";
import bcrypt from "bcrypt";
import ExcelJS from "exceljs";
import {
  importStudentRowSchema,
  ImportStudentRowDTO,
} from "@/dtos/admin/StudentImport.dto";
import { StudentRepository } from "@/repositories/student.repository";
import userRepository from "@/repositories/user.repository";
import { BadRequestError } from "@/utils/errors";
import logger from "@/utils/logger";
import { MessageUtil } from "@/utils/MessageUtil";

export type SupportedSpreadsheetExtension = ".xlsx" | ".csv";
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

interface ParsedSpreadsheetRow {
  rowNumber: number;
  email: string;
  first_name: string;
  last_name: string;
  phone_number?: string | undefined;
  location?: string | undefined;
  skills?: string | undefined;
}

interface ValidatedImportCandidate {
  rowNumber: number;
  data: ImportStudentRowDTO;
}

const UPPER_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOWER_CHARS = "abcdefghijkmnopqrstuvwxyz";
const DIGIT_CHARS = "23456789";
const SPECIAL_CHARS = "!@#$%";
const ALL_PASSWORD_CHARS = `${UPPER_CHARS}${LOWER_CHARS}${DIGIT_CHARS}${SPECIAL_CHARS}`;

const PASSWORD_LENGTH = 10;
const BCRYPT_SALT_ROUNDS = 10;
const MAX_IMPORT_ROWS = 500;
const IMPORT_CONCURRENCY = 5;

const EXCEL_FORMULA_PREFIX_REGEX = /^[\s]*[=+\-@\t\r]/;

const EXPECTED_HEADERS = [
  "email",
  "first_name",
  "last_name",
  "phone_number",
  "location",
  "skills",
] as const;

function sanitizeExcelCell(value: string): string {
  if (EXCEL_FORMULA_PREFIX_REGEX.test(value)) {
    return `'${value}`;
  }
  return value;
}

function extractCellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value).trim();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText
        .map((part) => part.text)
        .join("")
        .trim();
    }
    if ("text" in value && typeof value.text === "string") {
      return value.text.trim();
    }
    if ("result" in value) {
      return extractCellText(value.result);
    }
  }
  return "";
}

function normalizeHeaderName(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, "_");
}

function pickRandomChar(charset: string): string {
  return charset.charAt(crypto.randomInt(0, charset.length));
}

function generateTemporaryPassword(length: number = PASSWORD_LENGTH): string {
  const chars: string[] = [
    pickRandomChar(UPPER_CHARS),
    pickRandomChar(LOWER_CHARS),
    pickRandomChar(DIGIT_CHARS),
    pickRandomChar(SPECIAL_CHARS),
  ];

  while (chars.length < length) {
    chars.push(pickRandomChar(ALL_PASSWORD_CHARS));
  }

  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const current = chars[i];
    const target = chars[j];
    if (current !== undefined && target !== undefined) {
      chars[i] = target;
      chars[j] = current;
    }
  }

  return chars.join("");
}

function parseSkillsList(skillsRaw: string | undefined): string[] {
  if (!skillsRaw) return [];
  return skillsRaw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;

  async function runNext(): Promise<void> {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      const item = items[index];
      if (item !== undefined) {
        await worker(item);
      }
    }
  }

  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runNext()));
}

class StudentImportService {
  private readonly studentRepo = new StudentRepository();

  /**
   * Generate a sample .xlsx template for faculty student import.
   */
  async generateTemplateBuffer(): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet("Students");

    worksheet.columns = [
      { header: "email", key: "email", width: 28 },
      { header: "first_name", key: "first_name", width: 16 },
      { header: "last_name", key: "last_name", width: 20 },
      { header: "phone_number", key: "phone_number", width: 16 },
      { header: "location", key: "location", width: 22 },
      { header: "skills", key: "skills", width: 32 },
    ];

    worksheet.addRow({
      email: "22520001@gm.uit.edu.vn",
      first_name: "An",
      last_name: "Nguyen Van",
      phone_number: "0901234567",
      location: "Ho Chi Minh City",
      skills: "TypeScript, React, Node.js",
    });
    worksheet.addRow({
      email: "22520002@gm.uit.edu.vn",
      first_name: "Binh",
      last_name: "Tran Thi",
      phone_number: "0907654321",
      location: "Thu Duc City",
      skills: "Java, Spring Boot, PostgreSQL",
    });

    const output = await workbook.xlsx.writeBuffer();
    return Buffer.from(output);
  }

  private async loadWorksheet(
    fileBuffer: Buffer,
    fileExt: SupportedSpreadsheetExtension,
  ): Promise<ExcelJS.Worksheet> {
    const workbook = new ExcelJS.Workbook();

    try {
      const stream = Readable.from([fileBuffer]);
      if (fileExt === ".csv") {
        await workbook.csv.read(stream);
      } else {
        await workbook.xlsx.read(stream);
      }
    } catch {
      throw new BadRequestError({ message: MessageUtil.get("INVALID_SPREADSHEET_FILE") });
    }

    const worksheet = workbook.worksheets[0];
    if (!worksheet) {
      throw new BadRequestError({ message: "Uploaded spreadsheet contains no sheets" });
    }

    return worksheet;
  }

  private extractRows(worksheet: ExcelJS.Worksheet): ParsedSpreadsheetRow[] {
    const headerRow = worksheet.getRow(1);
    const columnMap = new Map<string, number>();

    headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const key = normalizeHeaderName(extractCellText(cell.value));
      if (key && !columnMap.has(key)) {
        columnMap.set(key, colNumber);
      }
    });

    const hasAnyKnownColumn = EXPECTED_HEADERS.some((header) => columnMap.has(header));
    if (!hasAnyKnownColumn) {
      throw new BadRequestError({
        message: "Missing required column headers (email, first_name, last_name)",
      });
    }

    const rows: ParsedSpreadsheetRow[] = [];
    for (let rowIndex = 2; rowIndex <= worksheet.rowCount; rowIndex += 1) {
      const row = worksheet.getRow(rowIndex);

      const readField = (fieldName: string): string => {
        const colIdx = columnMap.get(fieldName);
        if (colIdx === undefined) return "";
        return extractCellText(row.getCell(colIdx).value);
      };

      const email = readField("email").toLowerCase();
      const firstName = readField("first_name");
      const lastName = readField("last_name");
      const phoneNumber = readField("phone_number");
      const location = readField("location");
      const skills = readField("skills");

      // Skip trailing or completely empty rows
      if (!email && !firstName && !lastName && !phoneNumber && !location && !skills) {
        continue;
      }

      rows.push({
        rowNumber: rowIndex,
        email,
        first_name: firstName,
        last_name: lastName,
        phone_number: phoneNumber || undefined,
        location: location || undefined,
        skills: skills || undefined,
      });
    }

    return rows;
  }

  /**
   * Parse an uploaded .xlsx or .csv buffer, validate UIT emails, create Student accounts,
   * and return a detailed report along with a downloadable .xlsx workbook containing temporary passwords.
   */
  async importFromBuffer(
    fileBuffer: Buffer,
    fileExt: SupportedSpreadsheetExtension,
  ): Promise<StudentImportResponse> {
    const worksheet = await this.loadWorksheet(fileBuffer, fileExt);
    const parsedRows = this.extractRows(worksheet);

    if (parsedRows.length === 0) {
      throw new BadRequestError({ message: "Uploaded spreadsheet has no data rows" });
    }

    if (parsedRows.length > MAX_IMPORT_ROWS) {
      throw new BadRequestError({ message: MessageUtil.get("IMPORT_ROW_LIMIT_EXCEEDED") });
    }

    const results: StudentImportResultRow[] = [];
    const seenInFile = new Set<string>();
    const validCandidates: ValidatedImportCandidate[] = [];

    // Pass 1: Validate row schema and deduplicate within the uploaded file
    for (const row of parsedRows) {
      const parsed = importStudentRowSchema.safeParse({
        email: row.email,
        first_name: row.first_name,
        last_name: row.last_name,
        phone_number: row.phone_number,
        location: row.location,
        skills: row.skills,
      });

      if (!parsed.success) {
        const reason = parsed.error.issues.map((issue) => issue.message).join("; ");
        results.push({
          row: row.rowNumber,
          email: row.email,
          first_name: row.first_name,
          last_name: row.last_name,
          temporary_password: null,
          status: "failed",
          reason,
        });
        continue;
      }

      const validRow = parsed.data;
      if (seenInFile.has(validRow.email)) {
        results.push({
          row: row.rowNumber,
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

      validCandidates.push({
        rowNumber: row.rowNumber,
        data: validRow,
      });
    }

    // Pass 2: Chunked lookup of existing emails in the database
    const existingEmailSet = await userRepository.findExistingEmails(
      validCandidates.map((candidate) => candidate.data.email),
    );

    const rowsToCreate: ValidatedImportCandidate[] = [];
    for (const candidate of validCandidates) {
      if (existingEmailSet.has(candidate.data.email)) {
        results.push({
          row: candidate.rowNumber,
          email: candidate.data.email,
          first_name: candidate.data.first_name,
          last_name: candidate.data.last_name,
          temporary_password: null,
          status: "skipped",
          reason: "Account with this email already exists",
        });
      } else {
        rowsToCreate.push(candidate);
      }
    }

    // Pass 3: Provision accounts with bounded concurrency and compensating rollback
    await runWithConcurrency(rowsToCreate, IMPORT_CONCURRENCY, async (candidate) => {
      const { rowNumber, data: validRow } = candidate;
      let createdUserId: number | null = null;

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
            is_verified: true,
            // The temporary password must be changed at the first sign-in.
            must_change_password: true,
          },
        });
        createdUserId = createdUser.user_id;

        await this.studentRepo.create({
          studentData: {
            user_id: createdUser.user_id,
            phone_number: validRow.phone_number ?? null,
            location: validRow.location ?? null,
            skills: parseSkillsList(validRow.skills),
            // Imported students have not consented to being found by employers; they opt in themselves.
            open_for_opportunities: false,
          },
        });

        results.push({
          row: rowNumber,
          email: validRow.email,
          first_name: validRow.first_name,
          last_name: validRow.last_name,
          temporary_password: temporaryPassword,
          status: "created",
          reason: "Account created successfully",
        });
      } catch (err: unknown) {
        if (createdUserId !== null) {
          try {
            await userRepository.hardDelete(createdUserId);
          } catch (rollbackErr: unknown) {
            logger.error("Failed to rollback orphan user during student import", {
              userId: createdUserId,
              email: validRow.email,
              error: rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr),
            });
          }
        }

        const errorMessage =
          err instanceof Error ? err.message : "Failed to create student account";
        const isDuplicateRace =
          createdUserId === null && errorMessage.toLowerCase().includes("already exists");

        results.push({
          row: rowNumber,
          email: validRow.email,
          first_name: validRow.first_name,
          last_name: validRow.last_name,
          temporary_password: null,
          status: isDuplicateRace ? "skipped" : "failed",
          reason: isDuplicateRace ? "Account with this email already exists" : errorMessage,
        });
      }
    });

    results.sort((a, b) => a.row - b.row);

    const createdCount = results.filter((r) => r.status === "created").length;
    const skippedCount = results.filter((r) => r.status === "skipped").length;
    const failedCount = results.filter((r) => r.status === "failed").length;

    const resultBuffer = await this.buildResultWorkbook(results);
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

  private async buildResultWorkbook(results: StudentImportResultRow[]): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet("ImportResult");

    worksheet.columns = [
      { header: "row", key: "row", width: 8 },
      { header: "email", key: "email", width: 28 },
      { header: "first_name", key: "first_name", width: 16 },
      { header: "last_name", key: "last_name", width: 20 },
      { header: "temporary_password", key: "temporary_password", width: 20 },
      { header: "status", key: "status", width: 12 },
      { header: "reason", key: "reason", width: 40 },
    ];

    for (const item of results) {
      worksheet.addRow({
        row: item.row,
        email: sanitizeExcelCell(item.email),
        first_name: sanitizeExcelCell(item.first_name),
        last_name: sanitizeExcelCell(item.last_name),
        temporary_password: item.temporary_password ?? "",
        status: item.status,
        reason: sanitizeExcelCell(item.reason),
      });
    }

    const output = await workbook.xlsx.writeBuffer();
    return Buffer.from(output);
  }
}

export default new StudentImportService();
