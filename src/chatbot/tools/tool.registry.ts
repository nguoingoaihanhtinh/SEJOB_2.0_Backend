import type OpenAI from "openai";
import { z } from "zod";
import { AgentContext, ChatRichBlock, ToolTrace, UserRole } from "../chatbot.types";
import { TOOL_TIMEOUT_MS, withTimeout } from "../agent/agent.guardrails";

export interface AgentToolResult {
  llmSummary: string;
  blocks?: ChatRichBlock[] | undefined;
}

export interface AgentTool<TSchema extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  description: string;
  allowedRoles: UserRole[];
  labelVi: string;
  labelEn: string;
  parametersJsonSchema: Record<string, unknown>;
  schema: TSchema;
  execute(args: z.infer<TSchema>, ctx: AgentContext): Promise<AgentToolResult>;
}

export interface ToolExecutionOutcome {
  ok: boolean;
  llmSummary: string;
  blocks: ChatRichBlock[];
  trace: ToolTrace;
}

export class ToolRegistry {
  private readonly tools = new Map<string, AgentTool<any>>();

  register<TSchema extends z.ZodTypeAny>(tool: AgentTool<TSchema>): void {
    this.tools.set(tool.name, tool);
  }

  registerMany(tools: AgentTool<any>[]): void {
    for (const tool of tools) {
      this.register(tool);
    }
  }

  getTool(name: string): AgentTool<any> | undefined {
    return this.tools.get(name);
  }

  getToolsForRole(role: UserRole): AgentTool<any>[] {
    return Array.from(this.tools.values()).filter((tool) => tool.allowedRoles.includes(role));
  }

  getOpenAIToolsForRole(role: UserRole): OpenAI.Chat.ChatCompletionTool[] {
    return this.getToolsForRole(role).map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parametersJsonSchema,
      },
    }));
  }

  getToolLabel(name: string, lang: "vi" | "en" = "vi"): string {
    const tool = this.tools.get(name);
    if (!tool) return lang === "vi" ? `Đang chạy ${name}...` : `Running ${name}...`;
    return lang === "vi" ? tool.labelVi : tool.labelEn;
  }

  async executeTool(name: string, rawArgsJson: string, ctx: AgentContext): Promise<ToolExecutionOutcome> {
    const startedAt = Date.now();
    const tool = this.tools.get(name);

    if (!tool) {
      return {
        ok: false,
        llmSummary: `Error: Unknown tool "${name}".`,
        blocks: [],
        trace: {
          toolName: name,
          status: "error",
          durationMs: Date.now() - startedAt,
          error: "UNKNOWN_TOOL",
        },
      };
    }

    // Second-layer fail-closed RBAC check (even if prompt injection tries to invoke a forbidden tool)
    if (!tool.allowedRoles.includes(ctx.role)) {
      return {
        ok: false,
        llmSummary: `Permission denied: role "${ctx.role}" is not allowed to call "${name}".`,
        blocks: [],
        trace: {
          toolName: name,
          label: tool.labelVi,
          status: "error",
          durationMs: Date.now() - startedAt,
          error: "FORBIDDEN_ROLE",
        },
      };
    }

    let parsedJson: unknown;
    try {
      const text = rawArgsJson?.trim() ? rawArgsJson : "{}";
      parsedJson = JSON.parse(text);
    } catch {
      return {
        ok: false,
        llmSummary: `Invalid JSON arguments for tool "${name}".`,
        blocks: [],
        trace: {
          toolName: name,
          label: tool.labelVi,
          status: "error",
          durationMs: Date.now() - startedAt,
          error: "INVALID_JSON_ARGS",
        },
      };
    }

    const validated = tool.schema.safeParse(parsedJson);
    if (!validated.success) {
      const issues = validated.error.issues
        .map((i: z.ZodIssue) => `${i.path.join(".") || "input"}: ${i.message}`)
        .join("; ");
      return {
        ok: false,
        llmSummary: `Invalid arguments for tool "${name}": ${issues}`,
        blocks: [],
        trace: {
          toolName: name,
          label: tool.labelVi,
          status: "error",
          durationMs: Date.now() - startedAt,
          error: issues,
        },
      };
    }

    try {
      const result = await withTimeout(tool.execute(validated.data, ctx), TOOL_TIMEOUT_MS, tool.name);
      return {
        ok: true,
        llmSummary: result.llmSummary,
        blocks: result.blocks ?? [],
        trace: {
          toolName: name,
          label: tool.labelVi,
          status: "success",
          durationMs: Date.now() - startedAt,
          summary: result.llmSummary.slice(0, 160),
        },
      };
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        llmSummary: `Tool "${name}" failed: ${errorMessage}`,
        blocks: [],
        trace: {
          toolName: name,
          label: tool.labelVi,
          status: "error",
          durationMs: Date.now() - startedAt,
          error: errorMessage,
        },
      };
    }
  }
}
