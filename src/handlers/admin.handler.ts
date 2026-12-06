import { Request, Response } from "express";
import AdminService from "@/services/admin.service";
import studentImportService from "@/services/student_import.service";
import { importStudentsQuerySchema } from "@/dtos/admin/StudentImport.dto";
import { BadRequestError, UnauthorizedError } from "@/utils/errors";
import { MessageUtil } from "@/utils/MessageUtil";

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

const ALLOWED_EXCEL_EXTENSIONS = [".xlsx", ".xls", ".csv"];

export async function downloadStudentImportTemplate(req: Request, res: Response) {
  if (!req.user || req.user.role !== "Admin") {
    throw new UnauthorizedError({ message: MessageUtil.get("ADMIN_ACCESS_REQUIRED") });
  }

  const buffer = studentImportService.generateTemplateBuffer();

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
  if (!req.user || req.user.role !== "Admin") {
    throw new UnauthorizedError({ message: MessageUtil.get("ADMIN_ACCESS_REQUIRED") });
  }

  const file = req.file;
  if (!file) {
    throw new BadRequestError({ message: MessageUtil.get("NO_FILE_UPLOADED") });
  }

  const lowerName = file.originalname.toLowerCase();
  const hasValidExt = ALLOWED_EXCEL_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  if (!hasValidExt) {
    throw new BadRequestError({
      message: "Invalid file type. Only .xlsx, .xls, and .csv files are allowed.",
    });
  }

  const { format } = importStudentsQuerySchema.parse(req.query);
  const importResult = await studentImportService.importFromBuffer(file.buffer);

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
