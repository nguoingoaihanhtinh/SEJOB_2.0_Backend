export type UserRole = "Guest" | "Student" | "Employer" | "Admin";

export interface FAQ {
  id: string;
  question: string;
  answer: string;
  /** Keywords used for fuzzy matching */
  keywords: string[];
  /** Which roles this FAQ is relevant for. Empty = all roles */
  roles: UserRole[];
  /** Category for grouping / quick-option chips */
  category: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface PageContext {
  currentJobId?: number | undefined;
  currentApplicationId?: number | undefined;
  path?: string | undefined;
}

export interface AgentContext {
  userId?: number | undefined;
  role: UserRole;
  companyId?: number | undefined;
  pageContext?: PageContext | undefined;
  signal?: AbortSignal | undefined;
}

export type ToolExecutionStatus = "running" | "success" | "error";

export interface ToolTrace {
  toolName: string;
  label?: string | undefined;
  status: ToolExecutionStatus;
  durationMs: number;
  summary?: string | undefined;
  error?: string | undefined;
}

export interface JobCardItem {
  id: number;
  title: string;
  companyName?: string | undefined;
  companyLogo?: string | undefined;
  location?: string | undefined;
  salaryText?: string | undefined;
  matchPercentage?: number | undefined;
  deadline?: string | undefined;
}

export interface ApplicationCardItem {
  id: number;
  jobId: number;
  jobTitle: string;
  companyName?: string | undefined;
  status: string;
  submittedAt?: string | undefined;
  cvScore?: number | null | undefined;
}

export interface CvMatchBlockData {
  jobId: number;
  jobTitle?: string | undefined;
  score: number;
  analysis?: string | undefined;
  matchedSkills: string[];
  missingRequirements: string[];
  missingNiceToHaves?: string[] | undefined;
}

export interface CandidateCompareItem {
  applicationId: number;
  fullName: string;
  status: string;
  cvScore: number | null;
  matchedSkills: string[];
  missingRequirements: string[];
  breakdownSummary?: Record<string, { score: number; max: number }> | undefined;
}

export interface SkillGapBlockData {
  profileAnalysis: string;
  skillGaps: string[];
  recommendedCareerPaths: string[];
  actionableSteps: string[];
}

export type ChatRichBlock =
  | { type: "job_cards"; title?: string | undefined; items: JobCardItem[] }
  | { type: "application_list"; title?: string | undefined; items: ApplicationCardItem[] }
  | { type: "cv_match_card"; data: CvMatchBlockData }
  | { type: "candidate_comparison"; jobTitle?: string | undefined; items: CandidateCompareItem[] }
  | { type: "skill_gap_card"; data: SkillGapBlockData };

export type ChatResponseSource = "faq" | "ai" | "agent" | "fallback";

export type StreamEvent =
  | { type: "tool_start"; tool: string; label: string }
  | { type: "tool_end"; tool: string; status: "success" | "error"; durationMs: number; summary?: string | undefined }
  | { type: "delta"; text: string }
  | { type: "blocks"; blocks: ChatRichBlock[] }
  | { type: "suggestions"; suggestions: SuggestedQuestion[] }
  | { type: "done"; sessionId?: number | undefined; source: ChatResponseSource; toolTraces: ToolTrace[] }
  | { type: "error"; message: string; code?: string | undefined };

export interface ChatbotSessionRecord {
  id: number;
  user_id: number;
  role: UserRole;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface ChatbotMessageRecord {
  id: number;
  session_id: number;
  role: "user" | "assistant";
  content: string;
  blocks: ChatRichBlock[];
  tool_traces: ToolTrace[];
  source: string | null;
  created_at: string;
}

export interface ChatRequest {
  message: string;
  /** Conversation history (last N turns) */
  history?: ChatMessage[] | undefined;
  /** Server-verified user role (never trust client-supplied role) */
  userRole?: UserRole | undefined;
  /** Server-verified authenticated user ID */
  userId?: number | undefined;
  /** Existing session ID owned by the authenticated user */
  sessionId?: number | undefined;
  /** Current frontend page context for context-aware assistance */
  pageContext?: PageContext | undefined;
}

export interface SuggestedQuestion {
  id: string;
  question: string;
  category: string;
}

export interface ChatResponse {
  answer: string;
  source: ChatResponseSource;
  /** Contextual quick-option chips to show above the input */
  suggestions: SuggestedQuestion[];
  matchedFaqId?: string | undefined;
  sessionId?: number | undefined;
  blocks?: ChatRichBlock[] | undefined;
  toolTraces?: ToolTrace[] | undefined;
}

export interface SuggestionsRequest {
  /** Current text in the input box (can be empty) */
  input: string;
  userRole?: UserRole | undefined;
}
