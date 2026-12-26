// `natural` v8 imports ESM-only `afinn-165` at package root (via recommendation.service -> vectorization.ts).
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
        callback(idx, tokens.filter((t) => t === needle).length);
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

import { z } from "zod";
import type OpenAI from "openai";
import {
  checkRateLimit,
  isDynamicDataIntent,
  MAX_TOOL_ROUNDS,
  RATE_LIMIT_PER_MINUTE,
  resetRateLimits,
  sanitizeUserInput,
} from "@/chatbot/agent/agent.guardrails";
import {
  createDefaultToolRegistry,
  createThinkTagStreamFilter,
  runAgent,
  stripThinkTags,
} from "@/chatbot/agent/agent.orchestrator";
import { buildAgentSystemPrompt } from "@/chatbot/agent/agent.prompts";
import { retrieveKnowledge } from "@/chatbot/rag/knowledge.retriever";
import { ToolRegistry } from "@/chatbot/tools/tool.registry";
import { employerTools } from "@/chatbot/tools/employer.tools";
import companyRepository from "@/repositories/company.repository";
import ApplicationRepository from "@/repositories/application.repository";
import { StreamEvent } from "@/chatbot/chatbot.types";

describe("agent.guardrails", () => {
  beforeEach(() => {
    resetRateLimits();
  });

  it("sanitizes control characters and rejects empty or oversized input", () => {
    expect(sanitizeUserInput("  hello\u0000 world  ")).toEqual({ ok: true, text: "hello world" });
    expect(sanitizeUserInput("   \n  ").ok).toBe(false);
    expect(sanitizeUserInput("a".repeat(1001)).ok).toBe(false);
  });

  it("enforces per-key sliding-window rate limits", () => {
    const start = 1_000_000;
    for (let i = 0; i < RATE_LIMIT_PER_MINUTE; i += 1) {
      expect(checkRateLimit("user:1", start + i * 100).allowed).toBe(true);
    }
    const blocked = checkRateLimit("user:1", start + RATE_LIMIT_PER_MINUTE * 100);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(1);
    // Different user is unaffected
    expect(checkRateLimit("user:2", start + RATE_LIMIT_PER_MINUTE * 100).allowed).toBe(true);
  });

  it("detects Vietnamese and English dynamic data intents", () => {
    expect(isDynamicDataIntent("Tìm job thực tập Backend NodeJS ở Thủ Đức")).toBe(true);
    expect(isDynamicDataIntent("Job này có hợp với CV của tôi không?")).toBe(true);
    expect(isDynamicDataIntent("Compare top 3 applicants for my React job")).toBe(true);
    expect(isDynamicDataIntent("What is SEJobs?")).toBe(false);
  });
});

describe("ToolRegistry RBAC and safety", () => {
  it("exposes only role-appropriate tools in default registry", () => {
    const registry = createDefaultToolRegistry();
    const guestNames = registry.getToolsForRole("Guest").map((t) => t.name);
    const studentNames = registry.getToolsForRole("Student").map((t) => t.name);
    const employerNames = registry.getToolsForRole("Employer").map((t) => t.name);

    expect(guestNames).toEqual(
      expect.arrayContaining(["search_jobs", "get_job_detail", "search_companies", "search_platform_knowledge"]),
    );
    expect(guestNames).not.toContain("get_my_applications");
    expect(guestNames).not.toContain("analyze_cv_for_job");
    expect(guestNames).not.toContain("search_my_applicants");
    expect(guestNames).not.toContain("compare_applicants");

    expect(studentNames).toContain("get_my_applications");
    expect(studentNames).toContain("analyze_cv_for_job");
    expect(studentNames).not.toContain("compare_applicants");

    expect(employerNames).toContain("search_my_applicants");
    expect(employerNames).toContain("compare_applicants");
    expect(employerNames).toContain("get_recruitment_analytics");
    expect(employerNames).not.toContain("get_my_applications");
  });

  it("blocks forbidden tool execution even if called directly (fail-closed RBAC)", async () => {
    const registry = createDefaultToolRegistry();
    const outcome = await registry.executeTool("search_my_applicants", "{}", {
      role: "Student",
      userId: 10,
    });

    expect(outcome.ok).toBe(false);
    expect(outcome.trace.status).toBe("error");
    expect(outcome.trace.error).toBe("FORBIDDEN_ROLE");
  });

  it("returns structured error on invalid Zod arguments without throwing", async () => {
    const registry = new ToolRegistry();
    registry.register({
      name: "demo_tool",
      description: "demo",
      allowedRoles: ["Guest"],
      labelVi: "Demo",
      labelEn: "Demo",
      parametersJsonSchema: { type: "object" },
      schema: z.object({ count: z.number().int().min(1) }),
      async execute() {
        return { llmSummary: "ok" };
      },
    });

    const outcome = await registry.executeTool("demo_tool", '{"count": 0}', { role: "Guest" });
    expect(outcome.ok).toBe(false);
    expect(outcome.trace.status).toBe("error");
    expect(outcome.llmSummary).toContain("Invalid arguments");
  });
});

describe("buildAgentSystemPrompt", () => {
  it("injects pageContext IDs when present", () => {
    const prompt = buildAgentSystemPrompt({
      role: "Student",
      userId: 5,
      pageContext: { path: "/job", currentJobId: 123 },
    });
    expect(prompt).toContain("STUDENT");
    expect(prompt).toContain("currentJobId: 123");
    expect(prompt).toContain("/job");
  });
});

describe("knowledge.retriever (Hybrid RAG lexical fallback)", () => {
  it("retrieves job approval guide for paraphrased Vietnamese question", async () => {
    const chunks = await retrieveKnowledge(
      "làm sao để tin tuyển dụng của công ty mình lên sóng ngay không cần chờ admin duyệt?",
      "Employer",
      3,
    );

    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks[0]?.id).toBe("guide-job-approval");
    expect(chunks[0]?.source).toBe("lexical");
  });

  it("filters out employer-only guides for Guests when role-scoped", async () => {
    const chunks = await retrieveKnowledge("kanban kéo thả pipeline ứng viên", "Guest", 4);
    expect(chunks.some((c) => c.id === "guide-kanban-pipeline")).toBe(false);
  });
});

describe("employer.tools ownership checks", () => {
  it("refuses compare_applicants when any application belongs to another company", async () => {
    jest.spyOn(companyRepository, "findSummaryByUserId").mockResolvedValue({
      id: 100,
      name: "Company A",
    } as any);
    jest.spyOn(ApplicationRepository, "findOne")
      .mockResolvedValueOnce({ id: 1, company_id: 100, full_name: "Alice" } as any)
      .mockResolvedValueOnce({ id: 2, company_id: 200, full_name: "Bob (other company)" } as any);

    const compareTool = employerTools.find((t) => t.name === "compare_applicants")!;
    await expect(
      compareTool.execute({ applicationIds: [1, 2] }, { role: "Employer", userId: 7 }),
    ).rejects.toThrow(/Permission denied/i);
  });
});

describe("runAgent orchestrator loop", () => {
  it("executes a tool round and streams tool_start, tool_end, delta events", async () => {
    const registry = new ToolRegistry();
    registry.register({
      name: "search_jobs",
      description: "Search jobs",
      allowedRoles: ["Guest"],
      labelVi: "Đang tìm job...",
      labelEn: "Searching jobs...",
      parametersJsonSchema: { type: "object" },
      schema: z.object({ keyword: z.string() }),
      async execute(args) {
        return {
          llmSummary: `Found 1 job for ${args.keyword}`,
          blocks: [{ type: "job_cards", items: [{ id: 1, title: "NodeJS Intern" }] }],
        };
      },
    });

    async function* makeStream(chunks: any[]) {
      for (const c of chunks) yield c;
    }

    const createMock = jest
      .fn()
      .mockResolvedValueOnce(
        makeStream([
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: "tc_1", function: { name: "search_jobs", arguments: '{"key' } },
                  ],
                },
              },
            ],
          },
          {
            choices: [
              {
                delta: {
                  tool_calls: [{ index: 0, function: { arguments: 'word":"NodeJS"}' } }],
                },
              },
            ],
          },
        ]),
      )
      .mockResolvedValueOnce(
        makeStream([
          { choices: [{ delta: { content: "Mình tìm thấy " } }] },
          { choices: [{ delta: { content: "1 vị trí NodeJS Intern." } }] },
        ]),
      );

    const mockClient = { chat: { completions: { create: createMock } } } as unknown as OpenAI;
    const events: StreamEvent[] = [];

    const result = await runAgent({
      message: "Tìm job NodeJS",
      history: [],
      ctx: { role: "Guest" },
      registry,
      stream: true,
      client: mockClient,
      onEvent: (e) => events.push(e),
    });

    expect(result.source).toBe("agent");
    expect(result.answer).toBe("Mình tìm thấy 1 vị trí NodeJS Intern.");
    expect(result.blocks).toHaveLength(1);
    expect(result.toolTraces).toHaveLength(1);
    expect(result.toolTraces[0]?.status).toBe("success");
    expect(events.map((e) => e.type)).toEqual(["tool_start", "tool_end", "delta", "delta"]);
  });

  it("stops safely after MAX_TOOL_ROUNDS and forces final summary", async () => {
    const registry = new ToolRegistry();
    registry.register({
      name: "loop_tool",
      description: "always called",
      allowedRoles: ["Guest"],
      labelVi: "Loop...",
      labelEn: "Loop...",
      parametersJsonSchema: { type: "object" },
      schema: z.object({}),
      async execute() {
        return { llmSummary: "step done" };
      },
    });

    const createMock = jest.fn();
    for (let i = 0; i < MAX_TOOL_ROUNDS; i += 1) {
      createMock.mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                { id: `tc_${i}`, type: "function", function: { name: "loop_tool", arguments: "{}" } },
              ],
            },
          },
        ],
      });
    }
    createMock.mockResolvedValueOnce({
      choices: [{ message: { content: "Final summarized response." } }],
    });

    const mockClient = { chat: { completions: { create: createMock } } } as unknown as OpenAI;

    const result = await runAgent({
      message: "Do something endlessly",
      history: [],
      ctx: { role: "Guest" },
      registry,
      stream: false,
      client: mockClient,
    });

    expect(createMock).toHaveBeenCalledTimes(MAX_TOOL_ROUNDS + 1);
    expect(result.toolTraces).toHaveLength(MAX_TOOL_ROUNDS);
    expect(result.answer).toBe("Final summarized response.");
    expect(result.source).toBe("agent");
  });
});

describe("think-tag filtering", () => {
  it("strips <think> blocks from non-streamed text", () => {
    expect(stripThinkTags("<think>internal reasoning</think>\nXin chào bạn!")).toBe("Xin chào bạn!");
    expect(stripThinkTags("Hello <THINK>hidden</THINK>world")).toBe("Hello world");
  });

  it("strips <think> blocks split arbitrarily across streaming chunks", () => {
    const filter = createThinkTagStreamFilter();
    const chunks = ["Chào ", "<thi", "nk>secret ", "thoughts</th", "ink>bạn nhé!"];
    const emitted = chunks.map((c) => filter.push(c)).join("") + filter.flush();
    expect(emitted).toBe("Chào bạn nhé!");
  });
});
