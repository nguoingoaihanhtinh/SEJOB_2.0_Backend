// `natural` v8 imports ESM-only `afinn-165` at package root, which Jest cannot parse in CJS mode.
// Stub only the tokenizer, stemmer, and TfIdf classes used by chatbot.service.ts.
jest.mock("natural", () => {
  class WordTokenizer {
    tokenize(text: string): string[] {
      return text.split(/\s+/).filter(Boolean);
    }
  }
  const PorterStemmer = {
    stem: (token: string) => token.toLowerCase(),
  };
  class TfIdf {
    private docs: string[] = [];
    addDocument(doc: string) {
      this.docs.push(doc.toLowerCase());
    }
    tfidfs(term: string, callback: (index: number, measure: number) => void) {
      const needle = term.toLowerCase();
      this.docs.forEach((doc, idx) => {
        const tokens = doc.split(/\s+/).filter(Boolean);
        const matches = tokens.filter((t) => t === needle).length;
        callback(idx, matches);
      });
    }
  }
  return {
    __esModule: true,
    default: { WordTokenizer, PorterStemmer, TfIdf },
    WordTokenizer,
    PorterStemmer,
    TfIdf,
  };
});

import type { Request, Response, NextFunction } from "express";
import { resolveChatbotRole, chat as chatHandler, suggestions as suggestionsHandler } from "@/chatbot/chatbot.handler";
import { optionalChatbotAuth } from "@/chatbot/chatbot.route";
import * as chatbotService from "@/chatbot/chatbot.service";
import chatbotRepository from "@/chatbot/chatbot.repository";
import userRepository from "@/repositories/user.repository";
import { generateToken } from "@/utils/jwt.util";
import {
  getChatbotModel,
  getChatbotOpenAI,
  OPENAI_CHATBOT_MODEL,
  OPENROUTER_CHATBOT_MODEL,
} from "@/utils/openai";
import { NotFoundError } from "@/utils/errors";

function mockResponse(): Response {
  const res: Partial<Response> = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res as Response;
}

describe("resolveChatbotRole", () => {
  it("normalizes known roles case-insensitively", () => {
    expect(resolveChatbotRole("student")).toBe("Student");
    expect(resolveChatbotRole("  Student ")).toBe("Student");
    expect(resolveChatbotRole("Employer")).toBe("Employer");
    expect(resolveChatbotRole("ADMIN")).toBe("Admin");
    expect(resolveChatbotRole("Manager")).toBe("Admin");
  });

  it("fails closed to Guest for missing or unknown roles", () => {
    expect(resolveChatbotRole(undefined)).toBe("Guest");
    expect(resolveChatbotRole(null)).toBe("Guest");
    expect(resolveChatbotRole("")).toBe("Guest");
    expect(resolveChatbotRole("SuperRoot")).toBe("Guest");
  });
});

describe("getChatbotModel", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("prefers CHATBOT_MODEL when set", () => {
    process.env.CHATBOT_MODEL = "  google/gemini-2.5-flash  ";
    process.env.OPENROUTER_API_KEY = "sk-or-test";
    expect(getChatbotModel()).toBe("google/gemini-2.5-flash");
  });

  it("uses OpenRouter chatbot default when OpenRouter or LLM key is configured", () => {
    delete process.env.CHATBOT_MODEL;
    process.env.OPENROUTER_API_KEY = "sk-or-test";
    expect(getChatbotModel()).toBe(OPENROUTER_CHATBOT_MODEL);

    delete process.env.OPENROUTER_API_KEY;
    process.env.LLM_API_KEY = "sk-llm-test";
    expect(getChatbotModel()).toBe(OPENROUTER_CHATBOT_MODEL);
  });

  it("falls back to OpenAI chatbot default otherwise", () => {
    delete process.env.CHATBOT_MODEL;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.LLM_API_KEY;
    expect(getChatbotModel()).toBe(OPENAI_CHATBOT_MODEL);
  });

  it("configures dedicated OpenAI-compatible client for NVIDIA NIM via CHATBOT_API_KEY and CHATBOT_BASE_URL", () => {
    process.env.CHATBOT_API_KEY = "nvapi-test-key";
    process.env.CHATBOT_BASE_URL = "https://integrate.api.nvidia.com/v1";
    const client = getChatbotOpenAI();
    expect(client).not.toBeNull();
    expect(client?.baseURL).toBe("https://integrate.api.nvidia.com/v1");
  });
});

describe("optionalChatbotAuth", () => {
  it("keeps req.user undefined and calls next() when no token is provided", async () => {
    const req = { headers: {}, cookies: {} } as unknown as Request;
    const next = jest.fn() as NextFunction;

    await optionalChatbotAuth(req, mockResponse(), next);

    expect(req.user).toBeUndefined();
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("authenticates an active user from Authorization Bearer header", async () => {
    const token = generateToken({ userId: 42, email: "sv@gm.uit.edu.vn", role: "Student" });
    jest.spyOn(userRepository, "findOne").mockResolvedValue({ user_id: 42, is_active: true } as any);

    const req = {
      headers: { authorization: `Bearer ${token}` },
      cookies: {},
    } as unknown as Request;
    const next = jest.fn() as NextFunction;

    await optionalChatbotAuth(req, mockResponse(), next);

    expect(req.user?.userId).toBe(42);
    expect(req.user?.role).toBe("Student");
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("authenticates an active user from HttpOnly access_token cookie", async () => {
    const token = generateToken({ userId: 99, email: "hr@company.com", role: "Employer" });
    jest.spyOn(userRepository, "findOne").mockResolvedValue({ user_id: 99, is_active: true } as any);

    const req = {
      headers: {},
      cookies: { access_token: token },
    } as unknown as Request;
    const next = jest.fn() as NextFunction;

    await optionalChatbotAuth(req, mockResponse(), next);

    expect(req.user?.userId).toBe(99);
    expect(req.user?.role).toBe("Employer");
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("fails closed to Guest on invalid token or deactivated account", async () => {
    const invalidReq = {
      headers: { authorization: "Bearer not-a-valid-jwt" },
      cookies: {},
    } as unknown as Request;
    const nextInvalid = jest.fn() as NextFunction;

    await optionalChatbotAuth(invalidReq, mockResponse(), nextInvalid);
    expect(invalidReq.user).toBeUndefined();
    expect(nextInvalid).toHaveBeenCalledTimes(1);

    const validToken = generateToken({ userId: 7, email: "banned@uit.edu.vn", role: "Student" });
    jest.spyOn(userRepository, "findOne").mockResolvedValue({ user_id: 7, is_active: false } as any);

    const inactiveReq = {
      headers: {},
      cookies: { access_token: validToken },
    } as unknown as Request;
    const nextInactive = jest.fn() as NextFunction;

    await optionalChatbotAuth(inactiveReq, mockResponse(), nextInactive);
    expect(inactiveReq.user).toBeUndefined();
    expect(nextInactive).toHaveBeenCalledTimes(1);
  });
});

describe("chatbot handlers anti-spoofing", () => {
  it("ignores spoofed userRole for unauthenticated chat requests", async () => {
    const chatSpy = jest.spyOn(chatbotService, "chat").mockResolvedValue({
      answer: "ok",
      source: "faq",
      suggestions: [],
    });

    const req = {
      body: { message: "hello", userRole: "Employer" },
    } as unknown as Request;
    const res = mockResponse();

    await chatHandler(req, res);

    expect(chatSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "hello",
        userRole: "Guest",
      }),
    );
    const callArg = chatSpy.mock.calls[0]?.[0];
    expect(callArg?.userId).toBeUndefined();
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      data: { answer: "ok", source: "faq", suggestions: [] },
    });
  });

  it("uses verified req.user role and forwards sessionId and pageContext", async () => {
    const chatSpy = jest.spyOn(chatbotService, "chat").mockResolvedValue({
      answer: "matched",
      source: "ai",
      suggestions: [],
      sessionId: 12,
    });

    const req = {
      user: { userId: 55, email: "sv@gm.uit.edu.vn", role: "student" },
      body: {
        message: "Job này hợp với tôi không?",
        userRole: "Admin",
        sessionId: 12,
        pageContext: { currentJobId: 101, path: "/job" },
      },
    } as unknown as Request;
    const res = mockResponse();

    await chatHandler(req, res);

    expect(chatSpy).toHaveBeenCalledWith({
      message: "Job này hợp với tôi không?",
      history: undefined,
      userRole: "Student",
      userId: 55,
      sessionId: 12,
      pageContext: { currentJobId: 101, path: "/job" },
    });
  });

  it("ignores spoofed userRole query param in suggestions handler", () => {
    const suggestSpy = jest.spyOn(chatbotService, "getSuggestions").mockReturnValue([]);

    const req = {
      query: { input: "how", userRole: "Admin" },
    } as unknown as Request;
    const res = mockResponse();

    suggestionsHandler(req, res);

    expect(suggestSpy).toHaveBeenCalledWith({ input: "how", userRole: "Guest" });
  });
});

describe("chatbot session ownership and graceful degradation", () => {
  it("returns [] from listUserSessions when migration 014 is not applied yet", async () => {
    jest.spyOn(chatbotRepository, "listSessionsByUser").mockRejectedValue({ code: "42P01", message: "relation does not exist" });

    const sessions = await chatbotService.listUserSessions(10);
    expect(sessions).toEqual([]);
  });

  it("throws NotFoundError when reading or deleting another user's session", async () => {
    jest.spyOn(chatbotRepository, "findSessionByIdForUser").mockResolvedValue(null);
    await expect(chatbotService.getUserSessionMessages(10, 999)).rejects.toBeInstanceOf(NotFoundError);

    jest.spyOn(chatbotRepository, "deleteSessionForUser").mockResolvedValue(false);
    await expect(chatbotService.deleteUserSession(10, 999)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("throws NotFoundError in chat() when authenticated user passes an unowned sessionId", async () => {
    jest.spyOn(chatbotRepository, "findSessionByIdForUser").mockResolvedValue(null);

    await expect(
      chatbotService.chat({
        message: "How do I apply for a job?",
        userId: 10,
        userRole: "Student",
        sessionId: 999,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("does not leak sessionId across users through the FAQ cache", async () => {
    jest.spyOn(chatbotRepository, "createSession")
      .mockResolvedValueOnce({
        id: 1,
        user_id: 10,
        role: "Student",
        title: "t1",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .mockResolvedValueOnce({
        id: 2,
        user_id: 20,
        role: "Student",
        title: "t2",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    jest.spyOn(chatbotRepository, "appendMessage").mockResolvedValue({
      id: 1,
      session_id: 1,
      role: "assistant",
      content: "ok",
      blocks: [],
      tool_traces: [],
      source: "faq",
      created_at: new Date().toISOString(),
    });
    jest.spyOn(chatbotRepository, "touchSession").mockResolvedValue(undefined);

    const first = await chatbotService.chat({
      message: "How do I apply for a job?",
      userId: 10,
      userRole: "Student",
    });
    const second = await chatbotService.chat({
      message: "How do I apply for a job?",
      userId: 20,
      userRole: "Student",
    });

    expect(first.sessionId).toBe(1);
    expect(second.sessionId).toBe(2);
    expect(first.source).toBe("faq");
    expect(second.source).toBe("faq");
  });
});
