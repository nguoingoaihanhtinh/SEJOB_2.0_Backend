import { login, googleLogin, register, getMe, logout, refreshToken } from "@/handlers/auth.handler";
import { Router } from "express";
import { authenticate } from "@/middlewares/auth.middleware";
import { requestPasswordReset, resetPassword, changePassword } from "@/handlers/auth.handler";
const router = Router();

router.post("/login", login);
router.post("/google", googleLogin);
router.post("/register", register);
router.get("/me", authenticate, getMe);
router.post("/logout", logout);
router.post("/refresh", refreshToken);

router.post("/password/forgot", requestPasswordReset);
router.post("/password/reset", resetPassword);
router.post("/password/change", authenticate, changePassword);

export default router;
