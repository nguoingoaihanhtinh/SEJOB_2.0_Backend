import { Request, Response } from "express";
import { z } from "zod";
import * as chatbotService from "./chatbot.service";
import { UserRole } from "./chatbot.types";
import { BadRequestError, UnauthorizedError } from "@/utils/errors";
import { MessageUtil } from "@/utils/MessageUtil";

const pageContextSchema = z
  .object({
    currentJobId: z.number().int().positive().optional(),
    currentApplicationId: z.number().int().positive().optional(),
    path: z.string().max(300).optional(),
  })
  .optional();

const chatSchema = z.object({
  message: z.string().min(1, "message is required").max(1000),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
      }),
    )
    .max(20)
    .optional(),
  sessionId: z.number().int().positive().optional(),
  pageContext: pageContextSchema,
  // Accepted only for backward compatibility with older clients; never trusted for authorization.
  userRole: z.enum(["Guest", "Student", "Employer", "Admin"]).optional(),
});

const suggestionsSchema = z.object({
  input: z.string().max(500).default(""),
  // Accepted only for backward compatibility; never trusted for authorization.
  userRole: z.enum(["Guest", "Student", "Employer", "Admin"]).optional(),
});

const listSessionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

/**
 * Normalize a server-verified JWT role string into a chatbot UserRole.
 * Unknown or missing roles fail closed to "Guest".
 */
export function resolveChatbotRole(rawRole?: string | null): UserRole {
  const normalized = rawRole?.trim().toLowerCase();
  if (normalized === "student") return "Student";
  if (normalized === "employer") return "Employer";
  if (normalized === "admin" || normalized === "manager") return "Admin";
  return "Guest";
}

function parseSessionIdParam(rawParam: string | string[] | undefined): number {
  const raw = Array.isArray(rawParam) ? rawParam[0] : rawParam;
  const id = Number(raw);
  if (!raw || !Number.isInteger(id) || id <= 0) {
    throw new BadRequestError({ message: MessageUtil.get("INVALID_CHATBOT_SESSION_ID") });
  }
  return id;
}

export async function chat(req: Request, res: Response) {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new BadRequestError({ message: parsed.error.issues.map((e) => e.message).join(", ") });
  }

  // Strictly derive identity & role from verified JWT (req.user). Unauthenticated users are always Guest.
  const role: UserRole = req.user ? resolveChatbotRole(req.user.role) : "Guest";
  const userId = req.user?.userId;

  const response = await chatbotService.chat({
    message: parsed.data.message,
    history: parsed.data.history,
    userRole: role,
    ...(userId !== undefined ? { userId } : {}),
    ...(parsed.data.sessionId !== undefined ? { sessionId: parsed.data.sessionId } : {}),
    ...(parsed.data.pageContext !== undefined ? { pageContext: parsed.data.pageContext } : {}),
  });

  return res.json({ success: true, data: response });
}

export async function chatStream(req: Request, res: Response) {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new BadRequestError({ message: parsed.error.issues.map((e) => e.message).join(", ") });
  }

  const role: UserRole = req.user ? resolveChatbotRole(req.user.role) : "Guest";
  const userId = req.user?.userId;
  const rateLimitKey = userId !== undefined ? `user:${userId}` : `ip:${req.ip || "unknown"}`;

  // Configure SSE headers (disable proxy buffering)
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }

  const abortController = new AbortController();
  const handleClose = () => {
    abortController.abort();
  };
  req.on("close", handleClose);

  const sendEvent = (event: unknown) => {
    if (!res.writableEnded && !abortController.signal.aborted) {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
  };

  try {
    await chatbotService.chatStream(
      {
        message: parsed.data.message,
        history: parsed.data.history,
        userRole: role,
        ...(userId !== undefined ? { userId } : {}),
        ...(parsed.data.sessionId !== undefined ? { sessionId: parsed.data.sessionId } : {}),
        ...(parsed.data.pageContext !== undefined ? { pageContext: parsed.data.pageContext } : {}),
      },
      {
        onEvent: sendEvent,
        signal: abortController.signal,
        rateLimitKey,
      },
    );
  } catch (err) {
    if (!res.writableEnded) {
      const message = err instanceof Error ? err.message : "Streaming failed";
      res.write(`data: ${JSON.stringify({ type: "error", message })}\n\n`);
    }
  } finally {
    req.off("close", handleClose);
    if (!res.writableEnded) {
      res.end();
    }
  }
}

export function suggestions(req: Request, res: Response) {
  const parsed = suggestionsSchema.safeParse(req.query);
  if (!parsed.success) {
    throw new BadRequestError({ message: parsed.error.issues.map((e) => e.message).join(", ") });
  }

  const role: UserRole = req.user ? resolveChatbotRole(req.user.role) : "Guest";

  const data = chatbotService.getSuggestions({
    input: parsed.data.input,
    userRole: role,
  });

  return res.json({ success: true, data });
}

export function faqs(req: Request, res: Response) {
  const role: UserRole = req.user
    ? resolveChatbotRole(req.user.role)
    : typeof req.query.role === "string"
      ? resolveChatbotRole(req.query.role)
      : "Guest";
  const data = chatbotService.listFaqs(role);
  return res.json({ success: true, data });
}

export function faqById(req: Request, res: Response) {
  const rawId = req.params["id"];
  const id = Array.isArray(rawId) ? (rawId[0] ?? "") : (rawId ?? "");
  const faq = chatbotService.getFaqById(id);
  if (!faq) {
    return res.status(404).json({ success: false, message: MessageUtil.get("FAQ_NOT_FOUND") });
  }
  return res.json({ success: true, data: faq });
}

export async function listSessions(req: Request, res: Response) {
  if (!req.user) {
    throw new UnauthorizedError({ message: MessageUtil.get("AUTHENTICATION_REQUIRED") });
  }

  const parsed = listSessionsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    throw new BadRequestError({ message: parsed.error.issues.map((e) => e.message).join(", ") });
  }

  const data = await chatbotService.listUserSessions(req.user.userId, {
    ...(parsed.data.limit !== undefined ? { limit: parsed.data.limit } : {}),
    ...(parsed.data.offset !== undefined ? { offset: parsed.data.offset } : {}),
  });

  return res.json({ success: true, data });
}

export async function getSessionMessages(req: Request, res: Response) {
  if (!req.user) {
    throw new UnauthorizedError({ message: MessageUtil.get("AUTHENTICATION_REQUIRED") });
  }

  const sessionId = parseSessionIdParam(req.params["id"]);
  const data = await chatbotService.getUserSessionMessages(req.user.userId, sessionId);
  return res.json({ success: true, data });
}

export async function deleteSession(req: Request, res: Response) {
  if (!req.user) {
    throw new UnauthorizedError({ message: MessageUtil.get("AUTHENTICATION_REQUIRED") });
  }

  const sessionId = parseSessionIdParam(req.params["id"]);
  await chatbotService.deleteUserSession(req.user.userId, sessionId);
  return res.json({ success: true, data: { id: sessionId, deleted: true } });
}
