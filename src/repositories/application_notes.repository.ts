import { supabase } from "@/config/supabase";
import { Database } from "@/types/database";

export type ApplicationNoteRow = Database["public"]["Tables"]["application_notes"]["Row"];

export interface ApplicationNoteWithAuthor extends ApplicationNoteRow {
  author: { user_id: number; first_name: string | null; last_name: string | null; avatar: string | null } | null;
}

const NOTE_SELECT = `
  id, application_id, company_id, author_user_id, content, created_at, updated_at,
  author:users!author_user_id(user_id, first_name, last_name, avatar)
`;

const IN_CHUNK = 200;

class ApplicationNotesRepository {
  async listByApplication(applicationId: number): Promise<ApplicationNoteWithAuthor[]> {
    const { data, error } = await supabase
      .from("application_notes")
      .select(NOTE_SELECT)
      .eq("application_id", applicationId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []) as unknown as ApplicationNoteWithAuthor[];
  }

  async findOne(id: number): Promise<ApplicationNoteRow | null> {
    const { data, error } = await supabase.from("application_notes").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    return (data as ApplicationNoteRow | null) ?? null;
  }

  async create(input: { application_id: number; company_id: number; author_user_id: number; content: string }) {
    const { data, error } = await supabase.from("application_notes").insert(input).select(NOTE_SELECT).single();
    if (error) throw error;
    return data as unknown as ApplicationNoteWithAuthor;
  }

  async delete(id: number): Promise<void> {
    const { error } = await supabase.from("application_notes").delete().eq("id", id);
    if (error) throw error;
  }

  /** Number of notes per application, for the list / Kanban badges. */
  async countByApplicationIds(applicationIds: number[]): Promise<Map<number, number>> {
    const counts = new Map<number, number>();
    for (let i = 0; i < applicationIds.length; i += IN_CHUNK) {
      const { data, error } = await supabase
        .from("application_notes")
        .select("application_id")
        .in("application_id", applicationIds.slice(i, i + IN_CHUNK));
      if (error) throw error;
      for (const row of (data ?? []) as { application_id: number }[]) {
        counts.set(row.application_id, (counts.get(row.application_id) ?? 0) + 1);
      }
    }
    return counts;
  }

  async getTagsByApplicationIds(applicationIds: number[]): Promise<Map<number, string[]>> {
    const tags = new Map<number, string[]>();
    for (let i = 0; i < applicationIds.length; i += IN_CHUNK) {
      const { data, error } = await supabase
        .from("applications")
        .select("id, tags")
        .in("id", applicationIds.slice(i, i + IN_CHUNK));
      if (error) throw error;
      for (const row of (data ?? []) as { id: number; tags: string[] | null }[]) {
        tags.set(row.id, row.tags ?? []);
      }
    }
    return tags;
  }

  async setTags(applicationId: number, tags: string[]): Promise<string[]> {
    const { data, error } = await supabase
      .from("applications")
      .update({ tags })
      .eq("id", applicationId)
      .select("tags")
      .single();
    if (error) throw error;
    return ((data as { tags: string[] | null }).tags ?? []) as string[];
  }

  /** Tags the company already uses, most used first (for suggestions and the filter). */
  async listCompanyTags(companyId: number): Promise<{ tag: string; count: number }[]> {
    const { data, error } = await supabase
      .from("applications")
      .select("tags")
      .eq("company_id", companyId)
      .neq("tags", "{}")
      .limit(5000);
    if (error) throw error;
    const counts = new Map<string, number>();
    for (const row of (data ?? []) as { tags: string[] | null }[]) {
      for (const tag of row.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return [...counts.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count);
  }
}

export default new ApplicationNotesRepository();
