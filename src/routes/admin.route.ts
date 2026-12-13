import { Router } from "express";
import {
  downloadStudentImportTemplate,
  getAdminDashboard,
  importStudentsFromExcel,
} from "@/handlers/admin.handler";
import { authenticate } from "@/middlewares/auth.middleware";
import { authorizeRoles } from "@/middlewares/authorizeRoles";
import { requireRole } from "@/middlewares/role.middleware";
import { upload } from "@/middlewares/upload.middleware";
import { Database } from "@/types/database";

type UserRole = Database["public"]["Enums"]["role"];

const router = Router();

router.get("/dashboard", authenticate, requireRole("Admin" as UserRole), getAdminDashboard);
router.get(
  "/students/import/template",
  authenticate,
  authorizeRoles("Admin"),
  downloadStudentImportTemplate,
);
router.post(
  "/students/import",
  authenticate,
  authorizeRoles("Admin"),
  upload.single("file"),
  importStudentsFromExcel,
);

export default router;
