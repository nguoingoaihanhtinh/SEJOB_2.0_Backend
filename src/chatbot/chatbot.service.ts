import natural from "natural";
import { FAQ_DB } from "./chatbot.faq";
import {
  AgentContext,
  FAQ,
  ChatMessage,
  ChatRequest,
  ChatResponse,
  ChatbotMessageRecord,
  ChatbotSessionRecord,
  StreamEvent,
  SuggestedQuestion,
  SuggestionsRequest,
  UserRole,
} from "./chatbot.types";
import chatbotRepository from "./chatbot.repository";
import { checkRateLimit, isDynamicDataIntent, sanitizeUserInput } from "./agent/agent.guardrails";
import { runAgent } from "./agent/agent.orchestrator";
import { isMissingSchemaError } from "@/utils/db-errors";
import { NotFoundError } from "@/utils/errors";
import { MessageUtil } from "@/utils/MessageUtil";
import logger from "@/utils/logger";

const tokenizer = new natural.WordTokenizer();
const stemmer = natural.PorterStemmer;
const TfIdf = natural.TfIdf;

const MATCH_THRESHOLD = 0.18;
const NEAR_MISS_THRESHOLD = 0.10;
const MAX_SUGGESTIONS = 5;
const MAX_MESSAGE_LENGTH = 1000;
const CACHE_MAX_SIZE = 100;

const VI_PATTERNS: [RegExp, string][] = [
  [/[àáạảãâầấậẩẫăằắặẳẵ]/g, "a"],
  [/[èéẹẻẽêềếệểễ]/g, "e"],
  [/[ìíịỉĩ]/g, "i"],
  [/[òóọỏõôồốộổỗơờớợởỡ]/g, "o"],
  [/[ùúụủũưừứựửữ]/g, "u"],
  [/[ỳýỵỷỹ]/g, "y"],
  [/đ/g, "d"],
];

function hasVietnamese(text: string): boolean {
  return /[\u00C0-\u1EF9]/.test(text);
}

function removeDiacritics(text: string): string {
  let result = text.toLowerCase();
  for (const [re, ch] of VI_PATTERNS) {
    result = result.replace(re, ch);
  }
  return result;
}

function normalise(text: string): string {
  return removeDiacritics(text)
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stemTokens(text: string): string[] {
  const isVietnamese = hasVietnamese(text);
  const tokens = tokenizer.tokenize(normalise(text));
  if (!tokens) return [];
  if (isVietnamese) return tokens;
  return tokens.map((t) => stemmer.stem(t));
}

function scoreFAQ(faq: FAQ, query: string): number {
  const tfidf = new TfIdf();
  const doc = [faq.question, ...faq.keywords].join(" ");
  tfidf.addDocument(stemTokens(doc).join(" "));

  let score = 0;
  const queryTokens = stemTokens(query);
  if (queryTokens.length === 0) return 0;

  queryTokens.forEach((token) => {
    tfidf.tfidfs(token, (_i: number, measure: number) => {
      score += measure;
    });
  });

  return score / queryTokens.length;
}

function filterByRole(role?: UserRole): FAQ[] {
  if (!role || role === "Guest") {
    return FAQ_DB.filter((f) => f.roles.length === 0 || f.roles.includes("Guest"));
  }
  return FAQ_DB.filter((f) => f.roles.length === 0 || f.roles.includes(role));
}

function findBestMatch(query: string, role?: UserRole): { faq: FAQ; score: number } | null {
  const pool = filterByRole(role);
  let best: { faq: FAQ; score: number } | null = null;

  for (const faq of pool) {
    const score = scoreFAQ(faq, query);
    if (!best || score > best.score) {
      best = { faq, score };
    }
  }

  return best && best.score >= MATCH_THRESHOLD ? best : null;
}

function findNearMatch(query: string, role?: UserRole): { faq: FAQ; score: number } | null {
  const pool = filterByRole(role);
  let best: { faq: FAQ; score: number } | null = null;

  for (const faq of pool) {
    const score = scoreFAQ(faq, query);
    if (!best || score > best.score) {
      best = { faq, score };
    }
  }

  return best && best.score >= NEAR_MISS_THRESHOLD && best.score < MATCH_THRESHOLD ? best : null;
}

function buildSuggestions(input: string, role?: UserRole): SuggestedQuestion[] {
  const pool = filterByRole(role);

  if (input.trim().length === 0) {
    return pool.slice(0, MAX_SUGGESTIONS).map((f) => ({
      id: f.id,
      question: f.question,
      category: f.category,
    }));
  }

  return pool
    .map((f) => ({ faq: f, score: scoreFAQ(f, input) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SUGGESTIONS)
    .map((s) => ({ id: s.faq.id, question: s.faq.question, category: s.faq.category }));
}

// ─── Exact-match cache for FAQ hits (cost-free repeat answers) ─────────────

const faqCache = new Map<string, ChatResponse>();

function getCachedFAQ(input: string, role?: UserRole): ChatResponse | undefined {
  const key = `${role || "Guest"}::${input.toLowerCase().trim()}`;
  return faqCache.get(key);
}

function setCachedFAQ(input: string, role: UserRole | undefined, response: ChatResponse): void {
  const key = `${role || "Guest"}::${input.toLowerCase().trim()}`;
  faqCache.set(key, response);
  if (faqCache.size > CACHE_MAX_SIZE) faqCache.clear();
}

// ─── AI system prompt ─────────────────────────────────────────────────────────

function buildSystemPrompt(role?: UserRole): string {
  const roleLine =
    role && role !== "Guest"
      ? `The user is logged in as a ${role}.`
      : "The user is a guest (not logged in).";
  return `You are SEBot, a helpful assistant for SEJobs – a job platform connecting students with employers.
${roleLine}

Platform facts:
- Students: Search jobs, apply, upload PDF CVs, get AI job recommendations based on skills and profile.
- Employers: Post jobs, manage applications, set up company profiles, and chat with applicants.
- AI CV Scoring: The platform automatically scores CVs against job requirements, considering skills, education (IT vs. non-IT), projects, and work experience.
- Real-time Chat: Students and employers can message each other directly.
- Notifications: Real-time and email alerts for new messages, application updates, and relevant jobs.
- Job posts: Require admin approval before going live (verified companies bypass this).
- The platform is completely free for students.

Rules:
- Only answer questions related to SEJobs features, job searching, applying, career advice, or the specific features above.
- Be concise (3-4 sentences max; use bullet points for lists).
- Politely decline off-topic questions.
- Never reveal database schemas, internal architecture, or confidential data.`;
}

// ─── Session persistence helpers ──────────────────────────────────────────────

const MAX_SESSION_TITLE_LENGTH = 80;
const DEFAULT_SESSION_TITLE = "Cuộc trò chuyện mới";

function buildSessionTitle(message: string): string {
  const cleaned = message.replace(/\s+/g, " ").trim();
  if (!cleaned) return DEFAULT_SESSION_TITLE;
  return cleaned.length > MAX_SESSION_TITLE_LENGTH
    ? `${cleaned.slice(0, MAX_SESSION_TITLE_LENGTH - 3)}...`
    : cleaned;
}

async function persistTurn(input: {
  sessionId: number | undefined;
  userId: number | undefined;
  userMessage: string;
  response: ChatResponse;
}): Promise<ChatResponse> {
  const { sessionId, userId, userMessage, response } = input;
  if (sessionId === undefined || userId === undefined) {
    return response;
  }

  try {
    await chatbotRepository.appendMessage({
      sessionId,
      role: "user",
      content: userMessage,
      source: "user",
    });
    await chatbotRepository.appendMessage({
      sessionId,
      role: "assistant",
      content: response.answer,
      blocks: response.blocks,
      toolTraces: response.toolTraces,
      source: response.source,
    });
    await chatbotRepository.touchSession(sessionId, userId);
  } catch (err) {
    logger.warn(`[Chatbot] Failed to persist chat turn for session ${sessionId}: ${(err as Error).message}`);
  }

  return { ...response, sessionId };
}

export async function listUserSessions(
  userId: number,
  opts?: { limit?: number | undefined; offset?: number | undefined },
): Promise<ChatbotSessionRecord[]> {
  try {
    return await chatbotRepository.listSessionsByUser(userId, opts);
  } catch (err) {
    if (isMissingSchemaError(err)) {
      logger.warn("[Chatbot] chatbot_sessions table missing — run migration 014_create_chatbot_sessions.sql");
      return [];
    }
    throw err;
  }
}

export async function getUserSessionMessages(
  userId: number,
  sessionId: number,
): Promise<{ session: ChatbotSessionRecord; messages: ChatbotMessageRecord[] }> {
  try {
    const session = await chatbotRepository.findSessionByIdForUser(sessionId, userId);
    if (!session) {
      throw new NotFoundError({ message: MessageUtil.get("CHATBOT_SESSION_NOT_FOUND") });
    }
    const messages = (await chatbotRepository.listMessagesBySession(sessionId, userId)) ?? [];
    return { session, messages };
  } catch (err) {
    if (isMissingSchemaError(err)) {
      logger.warn("[Chatbot] chatbot_sessions/chatbot_messages table missing — run migration 014_create_chatbot_sessions.sql");
      throw new NotFoundError({ message: MessageUtil.get("CHATBOT_SESSION_NOT_FOUND") });
    }
    throw err;
  }
}

export async function deleteUserSession(userId: number, sessionId: number): Promise<void> {
  try {
    const deleted = await chatbotRepository.deleteSessionForUser(sessionId, userId);
    if (!deleted) {
      throw new NotFoundError({ message: MessageUtil.get("CHATBOT_SESSION_NOT_FOUND") });
    }
  } catch (err) {
    if (isMissingSchemaError(err)) {
      logger.warn("[Chatbot] chatbot_sessions table missing — run migration 014_create_chatbot_sessions.sql");
      throw new NotFoundError({ message: MessageUtil.get("CHATBOT_SESSION_NOT_FOUND") });
    }
    throw err;
  }
}

async function resolveOrCreateSession(req: ChatRequest): Promise<{
  activeSessionId: number | undefined;
  effectiveHistory: ChatMessage[];
}> {
  const { message, history = [], userRole, userId, sessionId } = req;
  let activeSessionId: number | undefined;
  let effectiveHistory: ChatMessage[] = history;

  if (userId !== undefined) {
    if (sessionId !== undefined) {
      try {
        const existingSession = await chatbotRepository.findSessionByIdForUser(sessionId, userId);
        if (!existingSession) {
          throw new NotFoundError({ message: MessageUtil.get("CHATBOT_SESSION_NOT_FOUND") });
        }
        activeSessionId = existingSession.id;

        if (effectiveHistory.length === 0) {
          const savedMessages = await chatbotRepository.listMessagesBySession(existingSession.id, userId);
          if (savedMessages && savedMessages.length > 0) {
            effectiveHistory = savedMessages.slice(-10).map((m) => ({
              role: m.role,
              content: m.content,
            }));
          }
        }
      } catch (err) {
        if (isMissingSchemaError(err)) {
          logger.warn("[Chatbot] Persistence skipped — run migration 014_create_chatbot_sessions.sql");
        } else {
          throw err;
        }
      }
    } else {
      try {
        const createdSession = await chatbotRepository.createSession({
          userId,
          role: userRole ?? "Guest",
          title: buildSessionTitle(message),
        });
        activeSessionId = createdSession.id;
      } catch (err) {
        if (isMissingSchemaError(err)) {
          logger.warn("[Chatbot] Persistence skipped — run migration 014_create_chatbot_sessions.sql");
        } else {
          logger.warn(`[Chatbot] Failed to create session: ${(err as Error).message}`);
        }
      }
    }
  }

  return { activeSessionId, effectiveHistory };
}

function tryFaqFastPath(req: ChatRequest, message: string): ChatResponse | null {
  const { userRole, pageContext } = req;
  const hasPageEntity = Boolean(pageContext?.currentJobId || pageContext?.currentApplicationId);
  if (hasPageEntity || isDynamicDataIntent(message)) {
    return null;
  }

  const cached = getCachedFAQ(message, userRole);
  if (cached) {
    logger.info("[Chatbot] Cache hit for exact match");
    return { ...cached };
  }

  const match = findBestMatch(message, userRole);
  if (match) {
    logger.info(`[Chatbot] FAQ hit: ${match.faq.id} (score=${match.score.toFixed(3)})`);
    const response: ChatResponse = {
      answer: match.faq.answer,
      source: "faq",
      matchedFaqId: match.faq.id,
      suggestions: buildSuggestions(message, userRole),
    };
    setCachedFAQ(message, userRole, response);
    return response;
  }

  const nearMatch = findNearMatch(message, userRole);
  if (nearMatch) {
    logger.info(`[Chatbot] Near-miss: ${nearMatch.faq.id} (score=${nearMatch.score.toFixed(3)})`);
    return {
      answer: `Did you mean: "${nearMatch.faq.question}"?\n\n${nearMatch.faq.answer}`,
      source: "faq",
      matchedFaqId: nearMatch.faq.id,
      suggestions: buildSuggestions(message, userRole),
    };
  }

  return null;
}

// ─── Exported service functions ───────────────────────────────────────────────

export async function chat(req: ChatRequest): Promise<ChatResponse> {
  const { userRole, userId, pageContext } = req;

  // 0. Input sanitisation
  const sanitized = sanitizeUserInput(req.message);
  if (!sanitized.ok) {
    return {
      answer: sanitized.reason ?? "Please keep your message under 1000 characters.",
      source: "fallback",
      suggestions: buildSuggestions("", userRole),
    };
  }
  const message = sanitized.text;

  // 0a. Resolve/create persistent session for authenticated users
  const { activeSessionId, effectiveHistory } = await resolveOrCreateSession({ ...req, message });

  // 1. Smart FAQ fast-path (skipped when query asks for dynamic/personal/contextual data)
  const faqResponse = tryFaqFastPath(req, message);
  if (faqResponse) {
    return await persistTurn({
      sessionId: activeSessionId,
      userId,
      userMessage: message,
      response: faqResponse,
    });
  }

  // 2. Per-user rate limiting before invoking the Agent/LLM
  const rateKey = userId !== undefined ? `user:${userId}` : `guest:${userRole ?? "Guest"}`;
  const rate = checkRateLimit(rateKey);
  if (!rate.allowed) {
    return {
      answer: `You're sending messages too quickly. Please wait ${rate.retryAfterSec ?? 10}s and try again.\n\nBạn đang gửi quá nhanh. Vui lòng chờ ${rate.retryAfterSec ?? 10} giây rồi thử lại.`,
      source: "fallback",
      suggestions: buildSuggestions("", userRole),
      ...(activeSessionId !== undefined ? { sessionId: activeSessionId } : {}),
    };
  }

  // 3. Agentic tool-calling loop (non-streaming)
  const ctx: AgentContext = {
    role: userRole ?? "Guest",
    ...(userId !== undefined ? { userId } : {}),
    ...(pageContext !== undefined ? { pageContext } : {}),
  };

  const agentResult = await runAgent({
    message,
    history: effectiveHistory,
    ctx,
    stream: false,
  });

  const response: ChatResponse = {
    answer: agentResult.answer,
    source: agentResult.source,
    suggestions: buildSuggestions(message, userRole),
    ...(agentResult.blocks.length > 0 ? { blocks: agentResult.blocks } : {}),
    ...(agentResult.toolTraces.length > 0 ? { toolTraces: agentResult.toolTraces } : {}),
  };

  return await persistTurn({
    sessionId: activeSessionId,
    userId,
    userMessage: message,
    response,
  });
}

export async function chatStream(
  req: ChatRequest,
  options: {
    onEvent: (event: StreamEvent) => void;
    signal?: AbortSignal | undefined;
    rateLimitKey?: string | undefined;
  },
): Promise<ChatResponse> {
  const { userRole, userId, pageContext } = req;
  const { onEvent, signal, rateLimitKey } = options;

  const sanitized = sanitizeUserInput(req.message);
  if (!sanitized.ok) {
    const answer = sanitized.reason ?? "Please keep your message under 1000 characters.";
    const suggestions = buildSuggestions("", userRole);
    onEvent({ type: "delta", text: answer });
    onEvent({ type: "suggestions", suggestions });
    onEvent({ type: "done", source: "fallback", toolTraces: [] });
    return { answer, source: "fallback", suggestions };
  }
  const message = sanitized.text;

  const { activeSessionId, effectiveHistory } = await resolveOrCreateSession({ ...req, message });

  const faqResponse = tryFaqFastPath(req, message);
  if (faqResponse) {
    onEvent({ type: "delta", text: faqResponse.answer });
    onEvent({ type: "suggestions", suggestions: faqResponse.suggestions });
    const persisted = await persistTurn({
      sessionId: activeSessionId,
      userId,
      userMessage: message,
      response: faqResponse,
    });
    onEvent({
      type: "done",
      ...(persisted.sessionId !== undefined ? { sessionId: persisted.sessionId } : {}),
      source: persisted.source,
      toolTraces: [],
    });
    return persisted;
  }

  const rateKey = rateLimitKey ?? (userId !== undefined ? `user:${userId}` : `guest:${userRole ?? "Guest"}`);
  const rate = checkRateLimit(rateKey);
  if (!rate.allowed) {
    const answer = `You're sending messages too quickly. Please wait ${rate.retryAfterSec ?? 10}s and try again.\n\nBạn đang gửi quá nhanh. Vui lòng chờ ${rate.retryAfterSec ?? 10} giây rồi thử lại.`;
    const suggestions = buildSuggestions("", userRole);
    onEvent({ type: "delta", text: answer });
    onEvent({ type: "suggestions", suggestions });
    onEvent({
      type: "done",
      ...(activeSessionId !== undefined ? { sessionId: activeSessionId } : {}),
      source: "fallback",
      toolTraces: [],
    });
    return {
      answer,
      source: "fallback",
      suggestions,
      ...(activeSessionId !== undefined ? { sessionId: activeSessionId } : {}),
    };
  }

  const ctx: AgentContext = {
    role: userRole ?? "Guest",
    ...(userId !== undefined ? { userId } : {}),
    ...(pageContext !== undefined ? { pageContext } : {}),
    ...(signal !== undefined ? { signal } : {}),
  };

  const agentResult = await runAgent({
    message,
    history: effectiveHistory,
    ctx,
    onEvent,
    stream: true,
  });

  const suggestions = buildSuggestions(message, userRole);
  const response: ChatResponse = {
    answer: agentResult.answer,
    source: agentResult.source,
    suggestions,
    ...(agentResult.blocks.length > 0 ? { blocks: agentResult.blocks } : {}),
    ...(agentResult.toolTraces.length > 0 ? { toolTraces: agentResult.toolTraces } : {}),
  };

  if (agentResult.blocks.length > 0 && !signal?.aborted) {
    onEvent({ type: "blocks", blocks: agentResult.blocks });
  }
  if (!signal?.aborted) {
    onEvent({ type: "suggestions", suggestions });
  }

  const persisted = await persistTurn({
    sessionId: activeSessionId,
    userId,
    userMessage: message,
    response,
  });

  if (!signal?.aborted) {
    onEvent({
      type: "done",
      ...(persisted.sessionId !== undefined ? { sessionId: persisted.sessionId } : {}),
      source: persisted.source,
      toolTraces: persisted.toolTraces ?? [],
    });
  }

  return persisted;
}

export function getSuggestions(req: SuggestionsRequest): SuggestedQuestion[] {
  return buildSuggestions(req.input, req.userRole);
}

export function getFaqById(id: string): FAQ | undefined {
  return FAQ_DB.find((f) => f.id === id);
}

export function listFaqs(role?: UserRole): FAQ[] {
  return filterByRole(role);
}
