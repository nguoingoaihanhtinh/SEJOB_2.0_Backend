import { Router, Request, Response, NextFunction } from "express";
import { authenticate } from "@/middlewares/auth.middleware";
import { verifyToken } from "@/utils/jwt.util";
import logger from "@/utils/logger";
import {
  chat,
  chatStream,
  suggestions,
  faqs,
  faqById,
  listSessions,
  getSessionMessages,
  deleteSession,
} from "./chatbot.handler";

const router = Router();

/**
 * Optional authentication middleware for public chatbot routes.
 * Reads JWT from Authorization Bearer header first, then falls back to the HttpOnly `access_token` cookie.
 * Fails closed to Guest (req.user = undefined) on missing/expired/invalid tokens or deactivated accounts.
 */
export async function optionalChatbotAuth(req: Request, _res: Response, next: NextFunction) {
  let token: string | undefined;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    token = authHeader.split(" ")[1];
  }

  if (!token) {
    token = req.cookies?.access_token;
  }

  if (!token) {
    delete req.user;
    return next();
  }

  try {
    const decoded = verifyToken(token);
    const { default: userRepository } = await import("@/repositories/user.repository");
    const user = await userRepository.findOne({ user_id: decoded.userId, fields: "user_id, is_active" });

    if (!user || user.is_active === false) {
      delete req.user;
      return next();
    }

    req.user = decoded;
  } catch (err) {
    logger.debug(`[Chatbot] Optional auth fell back to Guest: ${(err as Error).message}`);
    delete req.user;
  }

  return next();
}

/**
 * @swagger
 * tags:
 *   name: Chatbot
 *   description: AI-powered SEBot assistant with RBAC, session persistence, and FAQ matching
 */

/**
 * @swagger
 * /api/chatbot/chat:
 *   post:
 *     summary: Send a message to the chatbot
 *     tags: [Chatbot]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [message]
 *             properties:
 *               message:
 *                 type: string
 *                 example: "How do I apply for a job?"
 *               history:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     role: { type: string, enum: [user, assistant] }
 *                     content: { type: string }
 *               sessionId:
 *                 type: integer
 *                 example: 12
 *               pageContext:
 *                 type: object
 *                 properties:
 *                   currentJobId: { type: integer }
 *                   currentApplicationId: { type: integer }
 *                   path: { type: string }
 *     responses:
 *       200:
 *         description: Chatbot response with answer, suggestions, and optional sessionId
 */
router.post("/chat", optionalChatbotAuth, chat);

/**
 * @swagger
 * /api/chatbot/chat/stream:
 *   post:
 *     summary: Stream a SEBot Agent response via Server-Sent Events (SSE)
 *     tags: [Chatbot]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [message]
 *             properties:
 *               message: { type: string }
 *               history:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     role: { type: string, enum: [user, assistant] }
 *                     content: { type: string }
 *               sessionId: { type: integer }
 *               pageContext:
 *                 type: object
 *                 properties:
 *                   currentJobId: { type: integer }
 *                   currentApplicationId: { type: integer }
 *                   path: { type: string }
 *     responses:
 *       200:
 *         description: SSE stream emitting tool_start, tool_end, delta, blocks, suggestions, done, error
 */
router.post("/chat/stream", optionalChatbotAuth, chatStream);

/**
 * @swagger
 * /api/chatbot/suggestions:
 *   get:
 *     summary: Get contextual quick-option chips based on current input
 *     tags: [Chatbot]
 *     parameters:
 *       - in: query
 *         name: input
 *         schema: { type: string }
 *         description: Current text in the chat input box
 *     responses:
 *       200:
 *         description: Array of suggested questions
 */
router.get("/suggestions", optionalChatbotAuth, suggestions);

/**
 * @swagger
 * /api/chatbot/faqs:
 *   get:
 *     summary: List all FAQs filtered by role
 *     tags: [Chatbot]
 *     parameters:
 *       - in: query
 *         name: role
 *         schema: { type: string, enum: [Guest, Student, Employer, Admin] }
 *     responses:
 *       200:
 *         description: Array of FAQ entries
 */
router.get("/faqs", optionalChatbotAuth, faqs);

/**
 * @swagger
 * /api/chatbot/faqs/{id}:
 *   get:
 *     summary: Get a single FAQ by ID
 *     tags: [Chatbot]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: FAQ entry
 *       404:
 *         description: FAQ not found
 */
router.get("/faqs/:id", faqById);

/**
 * @swagger
 * /api/chatbot/sessions:
 *   get:
 *     summary: List saved SEBot conversation sessions for the authenticated user
 *     tags: [Chatbot]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 50 }
 *       - in: query
 *         name: offset
 *         schema: { type: integer, minimum: 0 }
 *     responses:
 *       200:
 *         description: Array of chatbot sessions
 *       401:
 *         description: Unauthorized
 */
router.get("/sessions", authenticate, listSessions);

/**
 * @swagger
 * /api/chatbot/sessions/{id}/messages:
 *   get:
 *     summary: Get all messages (including blocks and tool traces) for a session owned by the user
 *     tags: [Chatbot]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Session metadata and messages
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Session not found
 */
router.get("/sessions/:id/messages", authenticate, getSessionMessages);

/**
 * @swagger
 * /api/chatbot/sessions/{id}:
 *   delete:
 *     summary: Delete a SEBot conversation session owned by the authenticated user
 *     tags: [Chatbot]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Session deleted
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Session not found
 */
router.delete("/sessions/:id", authenticate, deleteSession);

export default router;
