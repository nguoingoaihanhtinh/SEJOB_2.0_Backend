import { z } from "zod";
import { retrieveKnowledge } from "../rag/knowledge.retriever";
import { AgentTool } from "./tool.registry";

const searchKnowledgeSchema = z.object({
  query: z.string().min(2).max(300),
  topK: z.number().int().min(1).max(6).optional(),
});

export const ragTools: AgentTool<any>[] = [
  {
    name: "search_platform_knowledge",
    description:
      "Search the SEJobs & UIT knowledge base (FAQs, job approval flow, verified companies, UIT Google login, AI CV scoring weights, invitations, Kanban pipeline) using hybrid lexical + semantic retrieval.",
    allowedRoles: ["Guest", "Student", "Employer", "Admin"],
    labelVi: "Đang tra cứu tài liệu SEJobs & UIT...",
    labelEn: "Searching SEJobs & UIT knowledge base...",
    parametersJsonSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string", description: "Question or keywords about SEJobs policies/features" },
        topK: { type: "integer", minimum: 1, maximum: 6, description: "Number of relevant chunks to return (default 4)" },
      },
    },
    schema: searchKnowledgeSchema,
    async execute(args: z.infer<typeof searchKnowledgeSchema>, ctx) {
      const chunks = await retrieveKnowledge(args.query, ctx.role, args.topK ?? 4);
      if (chunks.length === 0) {
        return {
          llmSummary: "No relevant documentation found in the SEJobs/UIT knowledge base.",
        };
      }

      const formatted = chunks.map(
        (chunk, i) => `[${i + 1}] (${chunk.id}) ${chunk.title}\n${chunk.content}`,
      );
      return {
        llmSummary: `Retrieved ${chunks.length} knowledge chunk(s):\n\n${formatted.join("\n\n")}`,
      };
    },
  },
];
