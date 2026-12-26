import { supabase } from "@/config/supabase";
import { Json } from "@/types/database";
import {
  ChatRichBlock,
  ChatbotMessageRecord,
  ChatbotSessionRecord,
  ToolTrace,
  UserRole,
} from "./chatbot.types";

const DEFAULT_SESSION_LIMIT = 20;
const MAX_SESSION_LIMIT = 50;
const DEFAULT_MESSAGE_LIMIT = 100;
const MAX_MESSAGE_LIMIT = 200;

function normalizeRole(raw: string): UserRole {
  if (raw === "Student" || raw === "Employer" || raw === "Admin" || raw === "Guest") {
    return raw;
  }
  return "Guest";
}

function mapSessionRow(row: {
  id: number;
  user_id: number;
  role: string;
  title: string;
  created_at: string;
  updated_at: string;
}): ChatbotSessionRecord {
  return {
    id: row.id,
    user_id: row.user_id,
    role: normalizeRole(row.role),
    title: row.title,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function mapMessageRow(row: {
  id: number;
  session_id: number;
  role: string;
  content: string;
  blocks: Json;
  tool_traces: Json;
  source: string | null;
  created_at: string;
}): ChatbotMessageRecord {
  return {
    id: row.id,
    session_id: row.session_id,
    role: row.role === "assistant" ? "assistant" : "user",
    content: row.content,
    blocks: Array.isArray(row.blocks) ? (row.blocks as unknown as ChatRichBlock[]) : [],
    tool_traces: Array.isArray(row.tool_traces) ? (row.tool_traces as unknown as ToolTrace[]) : [],
    source: row.source,
    created_at: row.created_at,
  };
}

export class ChatbotRepository {
  async listSessionsByUser(
    userId: number,
    opts?: { limit?: number | undefined; offset?: number | undefined },
  ): Promise<ChatbotSessionRecord[]> {
    const limit = Math.min(Math.max(opts?.limit ?? DEFAULT_SESSION_LIMIT, 1), MAX_SESSION_LIMIT);
    const offset = Math.max(opts?.offset ?? 0, 0);

    const { data, error } = await supabase
      .from("chatbot_sessions")
      .select("id, user_id, role, title, created_at, updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) throw error;
    return (data ?? []).map(mapSessionRow);
  }

  async findSessionByIdForUser(sessionId: number, userId: number): Promise<ChatbotSessionRecord | null> {
    const { data, error } = await supabase
      .from("chatbot_sessions")
      .select("id, user_id, role, title, created_at, updated_at")
      .eq("id", sessionId)
      .eq("user_id", userId)
      .maybeSingle();

    if (error) throw error;
    return data ? mapSessionRow(data) : null;
  }

  async createSession(input: { userId: number; role: UserRole; title: string }): Promise<ChatbotSessionRecord> {
    const { data, error } = await supabase
      .from("chatbot_sessions")
      .insert({
        user_id: input.userId,
        role: input.role,
        title: input.title,
      })
      .select("id, user_id, role, title, created_at, updated_at")
      .single();

    if (error) throw error;
    return mapSessionRow(data);
  }

  async touchSession(sessionId: number, userId: number, title?: string): Promise<void> {
    const updatePayload: { updated_at: string; title?: string } = {
      updated_at: new Date().toISOString(),
    };
    if (title !== undefined) {
      updatePayload.title = title;
    }

    const { error } = await supabase
      .from("chatbot_sessions")
      .update(updatePayload)
      .eq("id", sessionId)
      .eq("user_id", userId);

    if (error) throw error;
  }

  async deleteSessionForUser(sessionId: number, userId: number): Promise<boolean> {
    const { data, error } = await supabase
      .from("chatbot_sessions")
      .delete()
      .eq("id", sessionId)
      .eq("user_id", userId)
      .select("id");

    if (error) throw error;
    return (data?.length ?? 0) > 0;
  }

  async listMessagesBySession(
    sessionId: number,
    userId: number,
    limit: number = DEFAULT_MESSAGE_LIMIT,
  ): Promise<ChatbotMessageRecord[] | null> {
    const session = await this.findSessionByIdForUser(sessionId, userId);
    if (!session) return null;

    const safeLimit = Math.min(Math.max(limit, 1), MAX_MESSAGE_LIMIT);

    const { data, error } = await supabase
      .from("chatbot_messages")
      .select("id, session_id, role, content, blocks, tool_traces, source, created_at")
      .eq("session_id", sessionId)
      .order("created_at", { ascending: true })
      .limit(safeLimit);

    if (error) throw error;
    return (data ?? []).map(mapMessageRow);
  }

  async appendMessage(input: {
    sessionId: number;
    role: "user" | "assistant";
    content: string;
    blocks?: ChatRichBlock[] | undefined;
    toolTraces?: ToolTrace[] | undefined;
    source?: string | null | undefined;
  }): Promise<ChatbotMessageRecord> {
    const { data, error } = await supabase
      .from("chatbot_messages")
      .insert({
        session_id: input.sessionId,
        role: input.role,
        content: input.content,
        blocks: (input.blocks ?? []) as unknown as Json,
        tool_traces: (input.toolTraces ?? []) as unknown as Json,
        source: input.source ?? null,
      })
      .select("id, session_id, role, content, blocks, tool_traces, source, created_at")
      .single();

    if (error) throw error;
    return mapMessageRow(data);
  }
}

export default new ChatbotRepository();
