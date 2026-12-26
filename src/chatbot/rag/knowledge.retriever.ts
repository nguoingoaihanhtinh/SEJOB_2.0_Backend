import { createEmbedding } from "@/utils/openai";
import { FAQ_DB } from "../chatbot.faq";
import { UserRole } from "../chatbot.types";

export interface KnowledgeDocument {
  id: string;
  title: string;
  content: string;
  keywords: string[];
  roles: UserRole[];
  category: string;
}

export interface RetrievedChunk {
  id: string;
  title: string;
  content: string;
  category: string;
  score: number;
  source: "lexical" | "hybrid";
}

const VI_PATTERNS: [RegExp, string][] = [
  [/[àáạảãâầấậẩẫăằắặẳẵ]/g, "a"],
  [/[èéẹẻẽêềếệểễ]/g, "e"],
  [/[ìíịỉĩ]/g, "i"],
  [/[òóọỏõôồốộổỗơờớợởỡ]/g, "o"],
  [/[ùúụủũưừứựửữ]/g, "u"],
  [/[ỳýỵỷỹ]/g, "y"],
  [/đ/g, "d"],
];

function normalizeText(text: string): string {
  let out = text.toLowerCase();
  for (const [pattern, replacement] of VI_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(text: string): string[] {
  const normalized = normalizeText(text);
  if (!normalized) return [];
  return normalized.split(" ").filter((t) => t.length > 1);
}

/**
 * Curated SEJobs & UIT platform guides that complement FAQ_DB for bilingual Hybrid RAG.
 */
const PLATFORM_GUIDES: KnowledgeDocument[] = [
  {
    id: "guide-job-approval",
    title: "Quy trình duyệt tin tuyển dụng & công ty đã xác minh (Verified Company)",
    content:
      "Mặc định, tin tuyển dụng mới đăng sẽ ở trạng thái Pending và cần Admin SEJobs kiểm duyệt trước khi hiển thị công khai. Các doanh nghiệp đã được xác minh (verified company / is_verified = true) sẽ được đăng tin và lên sóng ngay mà không cần chờ Admin duyệt từng bài.",
    keywords: [
      "duyet tin",
      "len song",
      "phe duyet",
      "kiem duyet",
      "admin duyet",
      "pending",
      "approved",
      "verified company",
      "xac minh cong ty",
      "instant approval",
      "post job live",
    ],
    roles: ["Employer", "Admin", "Guest"],
    category: "employer",
  },
  {
    id: "guide-uit-google-login",
    title: "Đăng nhập bằng tài khoản Google trường UIT (@gm.uit.edu.vn)",
    content:
      "Sinh viên UIT có thể đăng nhập nhanh bằng Google Workspace trường với tên miền @gm.uit.edu.vn. Hệ thống chỉ chấp nhận tài khoản email trường đã xác minh (không hỗ trợ Gmail cá nhân để đảm bảo định danh sinh viên UIT).",
    keywords: [
      "google login",
      "dang nhap google",
      "gm.uit.edu.vn",
      "email truong",
      "uit",
      "sinh vien uit",
      "workspace",
      "sso",
    ],
    roles: ["Guest", "Student", "Admin"],
    category: "account",
  },
  {
    id: "guide-cv-scoring-weights",
    title: "Cách hệ thống AI chấm điểm CV & tùy chỉnh trọng số công ty",
    content:
      "Hệ thống AI chấm điểm CV theo thang 100 dựa trên các nhóm tiêu chí: Kỹ năng kỹ thuật (bắt buộc A1, điểm cộng A2, độ sâu A3), Học vấn/Chuyên ngành (B1), Dự án (số lượng C1, độ liên quan C2, độ phức tạp C3), Chứng chỉ (D), và Kinh nghiệm làm việc (E). Doanh nghiệp có thể tùy chỉnh trọng số hoặc thêm tiêu chí riêng trong Cài đặt công ty > Cấu hình chấm điểm.",
    keywords: [
      "cham diem cv",
      "cv scoring",
      "trong so",
      "scoring weights",
      "ai score",
      "tieu chi danh gia",
      "match score",
      "phan tram phu hop",
    ],
    roles: [],
    category: "profile",
  },
  {
    id: "guide-invitations-auto-apply",
    title: "Lời mời ứng tuyển (Job Invitations) & tự động tạo đơn ứng tuyển",
    content:
      "Nhà tuyển dụng có thể tìm sinh viên đang bật chế độ mở cơ hội (open_for_opportunities) và gửi lời mời ứng tuyển trực tiếp (giới hạn tối đa 30 lời mời/24h mỗi công ty để chống spam). Khi sinh viên chấp nhận lời mời, hệ thống tự động tạo đơn ứng tuyển tương ứng cho vị trí đó.",
    keywords: [
      "loi moi",
      "moi ung tuyen",
      "invitation",
      "invite candidate",
      "chap nhan loi moi",
      "auto apply",
      "gioi han 30",
      "anti spam",
      "open for opportunities",
    ],
    roles: ["Student", "Employer", "Admin"],
    category: "jobs",
  },
  {
    id: "guide-kanban-pipeline",
    title: "Quản lý ứng viên dạng Kanban, ghi chú nội bộ & gắn thẻ (Tags)",
    content:
      "Trên trang quản lý ứng viên, Employer có thể kéo thả hồ sơ qua các giai đoạn (Applied → Viewed → Shortlisted → Interview_Scheduled → Offered → Hired / Rejected), cập nhật trạng thái hàng loạt, thêm ghi chú nội bộ (chỉ công ty thấy) và gắn thẻ (tags) để lọc nhanh.",
    keywords: [
      "kanban",
      "keo tha",
      "pipeline",
      "trang thai ung vien",
      "ghi chu",
      "notes",
      "tags",
      "the",
      "bulk status",
      "hang loat",
      "phong van",
    ],
    roles: ["Employer", "Admin"],
    category: "employer",
  },
];

function buildCorpus(): KnowledgeDocument[] {
  const faqDocs: KnowledgeDocument[] = FAQ_DB.map((faq) => ({
    id: faq.id,
    title: faq.question,
    content: faq.answer,
    keywords: faq.keywords,
    roles: faq.roles,
    category: faq.category,
  }));
  return [...PLATFORM_GUIDES, ...faqDocs];
}

const KNOWLEDGE_CORPUS = buildCorpus();
const embeddingCache = new Map<string, number[]>();

function filterByRole(docs: KnowledgeDocument[], role?: UserRole): KnowledgeDocument[] {
  if (!role || role === "Guest") {
    return docs.filter((d) => d.roles.length === 0 || d.roles.includes("Guest"));
  }
  return docs.filter((d) => d.roles.length === 0 || d.roles.includes(role));
}

function lexicalScore(doc: KnowledgeDocument, queryNormalized: string, queryTokens: string[]): number {
  if (queryTokens.length === 0) return 0;

  const titleNorm = normalizeText(doc.title);
  const contentNorm = normalizeText(doc.content);
  const keywordNorms = doc.keywords.map((k) => normalizeText(k));
  const titleTokens = new Set(tokenize(doc.title));
  const contentTokens = new Set(tokenize(doc.content));
  const keywordTokens = new Set(keywordNorms.flatMap((k) => k.split(" ").filter(Boolean)));

  let score = 0;

  for (const kw of keywordNorms) {
    if (kw.length > 2 && queryNormalized.includes(kw)) {
      score += 3.0;
    }
  }

  for (const token of queryTokens) {
    if (keywordTokens.has(token)) score += 2.0;
    if (titleTokens.has(token)) score += 1.5;
    if (contentTokens.has(token)) score += 0.8;
  }

  if (queryNormalized.length > 4 && (titleNorm.includes(queryNormalized) || contentNorm.includes(queryNormalized))) {
    score += 2.5;
  }

  return score / Math.sqrt(queryTokens.length);
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

async function getDocEmbedding(doc: KnowledgeDocument): Promise<number[] | null> {
  const cached = embeddingCache.get(doc.id);
  if (cached) return cached;

  const text = `${doc.title}\n${doc.content}\n${doc.keywords.join(", ")}`;
  const vec = await createEmbedding(text);
  if (vec) {
    embeddingCache.set(doc.id, vec);
  }
  return vec;
}

const RRF_K = 60;

/**
 * Retrieve relevant SEJobs/UIT knowledge chunks using Hybrid Retrieval
 * (weighted lexical scoring + optional semantic embeddings fused with Reciprocal Rank Fusion).
 * Degrades cleanly to lexical-only if embeddings are unavailable.
 */
export async function retrieveKnowledge(
  query: string,
  role?: UserRole,
  topK: number = 4,
): Promise<RetrievedChunk[]> {
  const pool = filterByRole(KNOWLEDGE_CORPUS, role);
  const queryNorm = normalizeText(query);
  const queryTokens = tokenize(query);
  const safeTopK = Math.min(Math.max(topK, 1), 8);

  const lexicalRanked = pool
    .map((doc) => ({ doc, score: lexicalScore(doc, queryNorm, queryTokens) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  // Skip external embedding network calls during unit tests unless explicitly opted in
  const useSemantic = process.env.NODE_ENV !== "test" || process.env.ENABLE_RAG_EMBEDDINGS_TEST === "true";
  const queryEmbedding = useSemantic ? await createEmbedding(query) : null;

  if (!queryEmbedding) {
    return lexicalRanked.slice(0, safeTopK).map((item) => ({
      id: item.doc.id,
      title: item.doc.title,
      content: item.doc.content,
      category: item.doc.category,
      score: Number(item.score.toFixed(4)),
      source: "lexical",
    }));
  }

  const semanticScored = await Promise.all(
    pool.map(async (doc) => {
      const docVec = await getDocEmbedding(doc);
      const score = docVec ? cosineSimilarity(queryEmbedding, docVec) : 0;
      return { doc, score };
    }),
  );

  const semanticRanked = semanticScored
    .filter((item) => item.score > 0.25)
    .sort((a, b) => b.score - a.score);

  const rrfScores = new Map<string, { doc: KnowledgeDocument; score: number }>();

  lexicalRanked.forEach((item, rank) => {
    const prev = rrfScores.get(item.doc.id);
    const contrib = 1 / (RRF_K + rank + 1);
    rrfScores.set(item.doc.id, { doc: item.doc, score: (prev?.score ?? 0) + contrib });
  });

  semanticRanked.forEach((item, rank) => {
    const prev = rrfScores.get(item.doc.id);
    const contrib = 1 / (RRF_K + rank + 1);
    rrfScores.set(item.doc.id, { doc: item.doc, score: (prev?.score ?? 0) + contrib });
  });

  return Array.from(rrfScores.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, safeTopK)
    .map((item) => ({
      id: item.doc.id,
      title: item.doc.title,
      content: item.doc.content,
      category: item.doc.category,
      score: Number(item.score.toFixed(5)),
      source: "hybrid",
    }));
}
