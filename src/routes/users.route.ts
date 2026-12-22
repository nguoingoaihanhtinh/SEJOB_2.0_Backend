import { createUser, deleteUser, getUserById, activeUser, getUsers, updateUser } from "@/handlers/users.handler";
import { authenticate } from "@/middlewares/auth.middleware";
import { authorizeRoles } from "@/middlewares/authorizeRoles";
import { Router } from "express";

const router = Router();

// GET /api/users - Get all users (admin only: the list exposes every user's email)
router.get("/", authenticate, authorizeRoles("Admin", "Manager"), getUsers);

// GET /api/users/:id - Get user by ID (self, staff, or an employer's applicant/invitee; checked in the handler)
router.get("/:id", authenticate, getUserById);

// POST /api/users - Create new user
router.post("/", authenticate, authorizeRoles("Admin"), createUser);

// PUT /api/users/:id - Update user
router.put("/:id", authenticate, authorizeRoles("Admin", "Student"), updateUser);

// DELETE /api/users/:id - Delete user
router.delete("/:id", authenticate, authorizeRoles("Admin"), deleteUser);

// ACTIVE /api/users/:id - Active user
router.put("/:id/active", authenticate, authorizeRoles("Admin"), activeUser);

export default router;
