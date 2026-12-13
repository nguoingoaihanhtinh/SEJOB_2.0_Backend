// src/middlewares/error.middleware.ts
import logger from "@/utils/logger";
import { Request, Response, NextFunction } from "express";
import { MulterError } from "multer";
import { ZodError } from "zod";

export interface CustomError extends Error {
  statusCode?: number;
  status?: string;
  isOperational?: boolean;
}

export const errorHandler = (err: CustomError, req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) {
    const message = err.issues
      .map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
      .join("; ");

    logger.warn(`[${req.method}] ${req.originalUrl} - 400 - ${message}`);

    return res.status(400).json({
      success: false,
      status_code: 400,
      status: "VALIDATION_ERROR",
      message: message || "Validation failed",
    });
  }

  if (err instanceof MulterError) {
    const statusCode = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    const message =
      err.code === "LIMIT_FILE_SIZE"
        ? "Uploaded file exceeds the maximum allowed size (3MB)"
        : err.message;

    logger.warn(`[${req.method}] ${req.originalUrl} - ${statusCode} - ${message}`);

    return res.status(statusCode).json({
      success: false,
      status_code: statusCode,
      status: "FILE_UPLOAD_ERROR",
      message,
    });
  }

  const statusCode = err.statusCode || 500;
  const status = err.status || "INTERNAL_SERVER_ERROR";
  const message = err.message || "Internal Server Error";

  logger.error(`[${req.method}] ${req.originalUrl} - ${statusCode} - ${message}\n${err.stack || ""}`);

  return res.status(statusCode).json({
    success: false,
    status_code: statusCode,
    status,
    message,
    ...(process.env.NODE_ENV === "development" && { stack: err.stack }),
  });
};
