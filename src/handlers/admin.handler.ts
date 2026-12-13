import { Request, Response } from "express";
import AdminService from "@/services/admin.service";
import studentImportService, { SupportedSpreadsheetExtension } from "@/services/student_import.service";
import { importStudentsQuerySchema } from "@/dtos/admin/StudentImport.dto";
import { BadRequestError, UnauthorizedError } from "@/utils/errors";
import { MessageUtil } from "@/utils/MessageUtil";
import validate from "@/utils/validate";

export async function getAdminDashboard(req: Request, res: Response) {
  if (!req.user || req.user.role !== "Admin") {
    throw new UnauthorizedError({ message: MessageUtil.get("ADMIN_ACCESS_REQUIRED") });
  }

  try {
    const dashboardData = await AdminService.getDashboardData();

    res.status(200).json({
      success: true,
      data: dashboardData,
    });
  } catch (error) {
    console.error("Dashboard handler error:", error);
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Failed to fetch dashboard data",
    });
  }
}

const ALLOWED_SPREADSHEET_EXTENSIONS: readonly SupportedSpreadsheetExtension[] = [".xlsx", ".csv"];

export async function downloadStudentImportTemplate(_req: Request, res: Response) {
  const buffer = await studentImportService.generateTemplateBuffer();

  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
  res.setHeader(
    "Content-Disposition",
    'attachment; filename="uit-students-import-template.xlsx"',
  );
  res.status(200).send(buffer);
}

export async function importStudentsFromExcel(req: Request, res: Response) {
  const file = req.file;
  if (!file) {
    throw new BadRequestError({ message: MessageUtil.get("NO_FILE_UPLOADED") });
  }

  const lowerName = file.originalname.toLowerCase();
  const matchedExt = ALLOWED_SPREADSHEET_EXTENSIONS.find((ext) => lowerName.endsWith(ext));
  if (!matchedExt) {
    throw new BadRequestError({
      message: "Invalid file type. Only .xlsx and .csv files are allowed.",
    });
  }

  const { format } = validate.schema_validate(importStudentsQuerySchema, req.query);
  const importResult = await studentImportService.importFromBuffer(file.buffer, matchedExt);

  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");

  if (format === "xlsx") {
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${importResult.fileName}"`,
    );
    return res.status(200).send(importResult.resultBuffer);
  }

  return res.status(200).json({
    success: true,
    data: {
      summary: importResult.summary,
      results: importResult.results,
      fileName: importResult.fileName,
      resultFileBase64: importResult.resultBuffer.toString("base64"),
    },
  });
}
