import {
  cancelInvitation,
  createInvitation,
  getCompanyInvitations,
  getStudentInvitations,
  respondToInvitation,
} from "@/handlers/job_invitations.handler";
import { authenticate } from "@/middlewares/auth.middleware";
import { authorizeRoles } from "@/middlewares/authorizeRoles";
import { Router } from "express";

const router = Router();

router.post("/", authenticate, authorizeRoles("Employer"), createInvitation);
router.get("/company", authenticate, authorizeRoles("Employer"), getCompanyInvitations);
router.get("/student", authenticate, authorizeRoles("Student"), getStudentInvitations);
router.patch("/:id/respond", authenticate, authorizeRoles("Student"), respondToInvitation);
router.delete("/:id", authenticate, authorizeRoles("Employer"), cancelInvitation);

export default router;
