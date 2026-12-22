import { Router } from "express";
import {
  createApplication,
  getApplication,
  listApplications,
  companyListApplications,
  updateApplication,
  companyUpdateApplication,
  companyGetApplication,
  adminListApplications,
  getApplicationByJobId,
  scoreApplication,
  companyBulkUpdateApplications,
  companyListApplicationNotes,
  companyCreateApplicationNote,
  companyDeleteApplicationNote,
  companyUpdateApplicationTags,
  companyListApplicationTags,
} from "@/handlers/applications.handler";
import { authenticate } from "@/middlewares/auth.middleware";
import { authorizeRoles } from "@/middlewares/authorizeRoles";

const router = Router();

router.get("/admin/list", authenticate, authorizeRoles("Admin"), adminListApplications);
router.get("/company/list", authenticate, authorizeRoles("Employer"), companyListApplications);
router.patch("/company/bulk-status", authenticate, authorizeRoles("Employer"), companyBulkUpdateApplications);
router.get("/company/tags", authenticate, authorizeRoles("Employer"), companyListApplicationTags); // before /company/:id
router.get("/company/:id/notes", authenticate, authorizeRoles("Employer"), companyListApplicationNotes);
router.post("/company/:id/notes", authenticate, authorizeRoles("Employer"), companyCreateApplicationNote);
router.delete("/company/:id/notes/:noteId", authenticate, authorizeRoles("Employer"), companyDeleteApplicationNote);
router.put("/company/:id/tags", authenticate, authorizeRoles("Employer"), companyUpdateApplicationTags);
router.get("/company/:id", authenticate, authorizeRoles("Employer"), companyGetApplication);
router.put("/company/:id", authenticate, authorizeRoles("Employer"), companyUpdateApplication);
// router.put("/company/:id/status", authenticate, updateApplicationStatus);

router.get("/", authenticate, authorizeRoles("Student"), listApplications);
router.get("/:id", authenticate, authorizeRoles("Student"), getApplication);
router.get("/:id/score", authenticate, scoreApplication);
router.get("/job/:jobId", authenticate, authorizeRoles("Student"), getApplicationByJobId);
router.post("/", authenticate, authorizeRoles("Student"), createApplication);
router.put("/:id", authenticate, authorizeRoles("Student"), updateApplication);

export default router;
