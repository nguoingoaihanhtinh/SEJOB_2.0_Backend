import { z } from "zod";
import { MAX_TAGS_PER_APPLICATION } from "@/utils/search-input";

// POST /api/applications/company/:id/notes
export const createApplicationNoteSchema = z.object({
  content: z.string().trim().min(1, "content is required").max(2000, "A note can have at most 2000 characters"),
});

// PUT /api/applications/company/:id/tags — replaces all tags of the application (normalised server-side).
export const updateApplicationTagsSchema = z.object({
  tags: z.array(z.string().max(100)).max(MAX_TAGS_PER_APPLICATION * 2, "Too many tags"),
});
