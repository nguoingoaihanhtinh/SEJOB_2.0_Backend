import type OpenAI from "openai";
import { getChatbotModel, getChatbotOpenAI } from "@/utils/openai";
import logger from "@/utils/logger";
import {
  AgentContext,
  ChatMessage,
  ChatResponseSource,
  ChatRichBlock,
  StreamEvent,
  ToolTrace,
} from "../chatbot.types";
import { ToolRegistry } from "../tools/tool.registry";
import { publicTools } from "../tools/public.tools";
import { studentTools } from "../tools/student.tools";
import { employerTools } from "../tools/employer.tools";
import { ragTools } from "../tools/rag.tools";
import { MAX_PARALLEL_TOOLS, MAX_TOOL_ROUNDS, redactSensitiveText } from "./agent.guardrails";
import { buildAgentSystemPrompt } from "./agent.prompts";

export function createDefaultToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  registry.registerMany(publicTools);
  registry.registerMany(studentTools);
  registry.registerMany(employerTools);
  registry.registerMany(ragTools);
  return registry;
}

const defaultRegistry = createDefaultToolRegistry();

export interface RunAgentInput {
  message: string;
  history: ChatMessage[];
  ctx: AgentContext;
  registry?: ToolRegistry | undefined;
  onEvent?: ((event: StreamEvent) => void) | undefined;
  stream?: boolean | undefined;
  client?: OpenAI | null | undefined;
}

export interface RunAgentOutput {
  answer: string;
  source: ChatResponseSource;
  blocks: ChatRichBlock[];
  toolTraces: ToolTrace[];
}

interface AccumulatedToolCall {
  id: string;
  name: string;
  arguments: string;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; message?: string };
  return e.name === "AbortError" || /abort/i.test(e.message ?? "");
}

const THINK_OPEN = "<think>";
const THINK_CLOSE = "</think>";

/**
 * Strip <think>...</think> reasoning blocks from a complete non-streamed string.
 */
export function stripThinkTags(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/<\/?think>/gi, "").trim();
}

/**
 * Stateful streaming filter that removes <think>...</think> blocks even when tags
 * are split arbitrarily across SSE delta chunks.
 */
export function createThinkTagStreamFilter(): { push(chunk: string): string; flush(): string } {
  let buffer = "";
  let inThink = false;

  const findPartialSuffix = (text: string, tag: string): number => {
    const maxLen = Math.min(text.length, tag.length - 1);
    for (let len = maxLen; len > 0; len -= 1) {
      if (text.endsWith(tag.slice(0, len))) {
        return len;
      }
    }
    return 0;
  };

  return {
    push(chunk: string): string {
      if (!chunk) return "";
      buffer += chunk;
      let output = "";

      while (buffer.length > 0) {
        const lower = buffer.toLowerCase();

        if (!inThink) {
          const openIdx = lower.indexOf(THINK_OPEN);
          if (openIdx !== -1) {
            output += buffer.slice(0, openIdx);
            buffer = buffer.slice(openIdx + THINK_OPEN.length);
            inThink = true;
            continue;
          }

          const partialLen = findPartialSuffix(lower, THINK_OPEN);
          if (partialLen > 0) {
            output += buffer.slice(0, buffer.length - partialLen);
            buffer = buffer.slice(buffer.length - partialLen);
            break;
          }

          output += buffer;
          buffer = "";
        } else {
          const closeIdx = lower.indexOf(THINK_CLOSE);
          if (closeIdx !== -1) {
            buffer = buffer.slice(closeIdx + THINK_CLOSE.length);
            inThink = false;
            continue;
          }

          const partialLen = findPartialSuffix(lower, THINK_CLOSE);
          buffer = partialLen > 0 ? buffer.slice(buffer.length - partialLen) : "";
          break;
        }
      }

      return output;
    },

    flush(): string {
      const rest = inThink ? "" : buffer;
      buffer = "";
      inThink = false;
      return rest;
    },
  };
}

function buildFallbackText(): string {
  return "I'm not sure how to answer that. Try rephrasing, or pick a suggested topic below. You can also reach us at support@sejobs.com.\n\nXin hãy thử diễn đạt lại câu hỏi hoặc chọn một chủ đề gợi ý bên dưới. Liên hệ support@sejobs.com để được trợ giúp.";
}

/**
 * Bounded ReAct / tool-calling loop with optional SSE token streaming.
 * - Filters tools by verified RBAC role.
 * - Executes up to MAX_PARALLEL_TOOLS calls concurrently per round.
 * - Separates concise tool summaries (for LLM) from structured UI blocks (for frontend cards).
 * - Safely exits on AbortSignal or after MAX_TOOL_ROUNDS.
 */
export async function runAgent(input: RunAgentInput): Promise<RunAgentOutput> {
  const { message, history, ctx, onEvent, stream = false } = input;
  const registry = input.registry ?? defaultRegistry;
  const openai = input.client !== undefined ? input.client : getChatbotOpenAI();

  if (!openai) {
    const fallback = buildFallbackText();
    if (stream) onEvent?.({ type: "delta", text: fallback });
    return { answer: fallback, source: "fallback", blocks: [], toolTraces: [] };
  }

  const tools = registry.getOpenAIToolsForRole(ctx.role);
  const model = getChatbotModel();

  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: buildAgentSystemPrompt(ctx) },
    ...history.slice(-10).map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    })),
    { role: "user", content: message },
  ];

  const collectedBlocks: ChatRichBlock[] = [];
  const toolTraces: ToolTrace[] = [];
  let finalAnswer = "";
  let usedAnyTool = false;

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      if (ctx.signal?.aborted) {
        return {
          answer: finalAnswer,
          source: usedAnyTool ? "agent" : "ai",
          blocks: collectedBlocks,
          toolTraces,
        };
      }

      let roundText = "";
      let toolCalls: AccumulatedToolCall[] = [];

      if (stream) {
        const completionStream = await openai.chat.completions.create(
          {
            model,
            messages,
            ...(tools.length > 0 ? { tools, tool_choice: "auto" as const } : {}),
            temperature: 0.3,
            max_tokens: 900,
            stream: true,
          },
          ctx.signal ? { signal: ctx.signal } : undefined,
        );

        const toolCallMap = new Map<number, AccumulatedToolCall>();
        const thinkFilter = createThinkTagStreamFilter();

        for await (const chunk of completionStream) {
          if (ctx.signal?.aborted) break;
          const delta = chunk.choices[0]?.delta;
          if (!delta) continue;

          if (delta.content) {
            const visible = thinkFilter.push(delta.content);
            if (visible) {
              roundText += visible;
              onEvent?.({ type: "delta", text: visible });
            }
          }

          if (Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const existing = toolCallMap.get(tc.index) ?? {
                id: tc.id ?? `call_${round}_${tc.index}`,
                name: "",
                arguments: "",
              };
              if (tc.id) existing.id = tc.id;
              if (tc.function?.name) existing.name += tc.function.name;
              if (tc.function?.arguments) existing.arguments += tc.function.arguments;
              toolCallMap.set(tc.index, existing);
            }
          }
        }

        const flushed = thinkFilter.flush();
        if (flushed && !ctx.signal?.aborted) {
          roundText += flushed;
          onEvent?.({ type: "delta", text: flushed });
        }

        toolCalls = Array.from(toolCallMap.values()).filter((tc) => tc.name.length > 0);
      } else {
        const completion = await openai.chat.completions.create(
          {
            model,
            messages,
            ...(tools.length > 0 ? { tools, tool_choice: "auto" as const } : {}),
            temperature: 0.3,
            max_tokens: 900,
            stream: false,
          },
          ctx.signal ? { signal: ctx.signal } : undefined,
        );

        const assistantMsg = completion.choices[0]?.message;
        roundText = stripThinkTags(assistantMsg?.content ?? "");

        if (Array.isArray(assistantMsg?.tool_calls)) {
          toolCalls = assistantMsg.tool_calls
            .filter((tc): tc is OpenAI.Chat.ChatCompletionMessageFunctionToolCall => tc.type === "function")
            .map((tc) => ({
              id: tc.id,
              name: tc.function.name,
              arguments: tc.function.arguments ?? "{}",
            }));
        }
      }

      if (roundText) {
        finalAnswer += (finalAnswer && !finalAnswer.endsWith("\n") ? "\n" : "") + roundText;
      }

      if (toolCalls.length === 0) {
        break;
      }

      usedAnyTool = true;
      const callsToRun = toolCalls.slice(0, MAX_PARALLEL_TOOLS);

      // Push assistant message with tool_calls for the next turn
      messages.push({
        role: "assistant",
        content: roundText || null,
        tool_calls: callsToRun.map((tc) => ({
          id: tc.id,
          type: "function" as const,
          function: {
            name: tc.name,
            arguments: tc.arguments || "{}",
          },
        })),
      });

      for (const tc of callsToRun) {
        onEvent?.({
          type: "tool_start",
          tool: tc.name,
          label: registry.getToolLabel(tc.name, "vi"),
        });
      }

      const settled = await Promise.allSettled(
        callsToRun.map((tc) => registry.executeTool(tc.name, tc.arguments, ctx)),
      );

      for (let i = 0; i < callsToRun.length; i += 1) {
        const tc = callsToRun[i]!;
        const outcome = settled[i];

        if (outcome && outcome.status === "fulfilled") {
          const val = outcome.value;
          toolTraces.push(val.trace);
          if (val.blocks.length > 0) {
            collectedBlocks.push(...val.blocks);
          }

          onEvent?.({
            type: "tool_end",
            tool: tc.name,
            status: val.ok ? "success" : "error",
            durationMs: val.trace.durationMs,
            ...(val.trace.summary ? { summary: val.trace.summary } : {}),
          });

          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: redactSensitiveText(val.llmSummary),
          });
        } else {
          const reason = outcome && outcome.status === "rejected" ? String(outcome.reason) : "Unknown error";
          toolTraces.push({
            toolName: tc.name,
            label: registry.getToolLabel(tc.name, "vi"),
            status: "error",
            durationMs: 0,
            error: reason,
          });
          onEvent?.({
            type: "tool_end",
            tool: tc.name,
            status: "error",
            durationMs: 0,
            summary: reason.slice(0, 120),
          });
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: `Tool "${tc.name}" failed: ${reason}`,
          });
        }
      }
    }

    // Safety finalization when tool loop hits MAX_TOOL_ROUNDS without producing final prose
    if (!finalAnswer.trim() && usedAnyTool && !ctx.signal?.aborted) {
      messages.push({
        role: "user",
        content: "Please summarize the information gathered from the tools above concisely without calling more tools.",
      });

      if (stream) {
        const finalStream = await openai.chat.completions.create(
          { model, messages, temperature: 0.3, max_tokens: 600, stream: true },
          ctx.signal ? { signal: ctx.signal } : undefined,
        );
        const finalThinkFilter = createThinkTagStreamFilter();
        for await (const chunk of finalStream) {
          if (ctx.signal?.aborted) break;
          const text = chunk.choices[0]?.delta?.content;
          if (text) {
            const visible = finalThinkFilter.push(text);
            if (visible) {
              finalAnswer += visible;
              onEvent?.({ type: "delta", text: visible });
            }
          }
        }
        const flushed = finalThinkFilter.flush();
        if (flushed && !ctx.signal?.aborted) {
          finalAnswer += flushed;
          onEvent?.({ type: "delta", text: flushed });
        }
      } else {
        const finalCompletion = await openai.chat.completions.create(
          { model, messages, temperature: 0.3, max_tokens: 600, stream: false },
          ctx.signal ? { signal: ctx.signal } : undefined,
        );
        finalAnswer = stripThinkTags(finalCompletion.choices[0]?.message?.content ?? "");
      }
    }

    if (!finalAnswer.trim()) {
      const fallback = buildFallbackText();
      if (stream && !ctx.signal?.aborted) onEvent?.({ type: "delta", text: fallback });
      return { answer: fallback, source: "fallback", blocks: collectedBlocks, toolTraces };
    }

    return {
      answer: finalAnswer.trim(),
      source: usedAnyTool ? "agent" : "ai",
      blocks: collectedBlocks,
      toolTraces,
    };
  } catch (err) {
    if (isAbortError(err) || ctx.signal?.aborted) {
      logger.info("[Chatbot Agent] Request aborted by client");
      return {
        answer: finalAnswer.trim(),
        source: usedAnyTool ? "agent" : "ai",
        blocks: collectedBlocks,
        toolTraces,
      };
    }

    logger.error(`[Chatbot Agent] Error: ${(err as Error).message}`);
    const fallback = buildFallbackText();
    if (stream) onEvent?.({ type: "delta", text: fallback });
    return { answer: fallback, source: "fallback", blocks: collectedBlocks, toolTraces };
  }
}
