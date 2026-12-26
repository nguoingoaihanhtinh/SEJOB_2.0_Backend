# Kế hoạch triển khai: Nâng cấp SEBot thành Agentic AI Assistant (Tool Calling + RAG + Streaming)

Tài liệu này mô tả lộ trình chi tiết nâng cấp **SEBot** trên cả `SEJOB_2.0_Backend` và `SEJOB_2.0_Frontend`, tái sử dụng tối đa các service nghiệp vụ hiện có (`jobs.service.ts`, `recommendation.service.ts`, `cv_scoring.service.ts`, `applications.service.ts`, `company_stats.service.ts`, `career_advice.service.ts`, `student.service.ts`).

---

## 1. Cải tiến của Agentic SEBot so với AI / SEBot cũ

### Các hạn chế của SEBot hiện tại trong codebase
1. **Không kết nối dữ liệu thật & dễ ảo giác (`hallucination`):** Trong `SEJOB_2.0_Backend/src/chatbot/chatbot.service.ts`, SEBot chỉ chạy so khớp TF-IDF trên mảng `FAQ_DB` tĩnh; nếu không khớp mới gọi LLM trả lời chay (stateless). Bot không thể truy vấn tin tuyển dụng trên Elasticsearch, không xem được đơn ứng tuyển, không đọc điểm chấm CV hay số liệu tuyển dụng trong Supabase.
2. **Lỗ hổng xác thực & nguy cơ giả mạo vai trò (RBAC):** Trong `SEJOB_2.0_Backend/src/chatbot/chatbot.route.ts`, route chỉ kiểm tra header `Authorization: Bearer ...` nên bỏ qua cookie HttpOnly `access_token` (trong khi Frontend đang gọi API bằng `withCredentials: true`). Ngoài ra, `chatbot.handler.ts` đang tin tưởng `req.body.userRole` khi `req.user` rỗng — người dùng chưa đăng nhập có thể tự gửi `userRole: "Employer"` hoặc `"Admin"`.
3. **Không hỗ trợ Streaming (độ trễ cảm nhận cao):** Endpoint `POST /api/chatbot/chat` chặn chờ đến khi LLM sinh xong toàn bộ câu trả lời rồi mới trả JSON một lần, khiến người dùng phải nhìn biểu tượng loading lâu.
4. **UI hiển thị hạn chế:** `SEJOB_2.0_Frontend/src/app/components/chatbot/ChatbotWidget.jsx` có chiều rộng cố định `320px`, chỉ render `<p>{msg.content}</p>` thuần text (không có Markdown, không có thẻ job/ứng viên tương tác, không tự biết người dùng đang xem trang Job hay Applicant nào, không có nút dừng sinh văn bản).
5. **Thiếu độ phủ theo vai trò:** `<ChatbotWidget />` hiện chỉ được gắn trong `MainLayout.jsx`, hoàn toàn **không xuất hiện** trong `CompanyLayout.jsx` và `AdminLayout.jsx` — nhà tuyển dụng và quản trị viên chưa thể dùng SEBot.
6. **Không lưu lịch sử & không truy vết hành vi AI:** Tải lại trang sẽ mất toàn bộ hội thoại; không ghi log lại bot đã gọi tool nào, tham số gì, tốn bao nhiêu thời gian hay thất bại ở đâu.

### Bảng so sánh tổng quan

| Tiêu chí | SEBot hiện tại (Cũ) | Agentic SEBot (Mới) |
| :--- | :--- | :--- |
| **Kiến trúc AI** | TF-IDF trên `FAQ_DB` tĩnh + gọi LLM 1 lượt (stateless) | **Agentic Loop (ReAct / Tool Calling)** tối đa 4 vòng lặp + **Hybrid RAG** |
| **Nguồn dữ liệu** | Chỉ văn bản FAQ cứng + kiến thức chung của model | **Dữ liệu sống (live)**: Elasticsearch jobs, đơn ứng tuyển, AI CV scoring, gợi ý ứng viên, recruitment analytics + kho tri thức SEJobs/UIT |
| **Xác thực & Bảo mật (RBAC)** | Chỉ đọc `Bearer` header; tin `userRole` từ request body | Xác thực qua JWT/HttpOnly cookie (`extractUser`), **fail-closed RBAC**, tách biệt tool theo vai trò, Zod validate tham số & chống prompt injection |
| **Tốc độ phản hồi (TTFT)** | Chờ toàn bộ câu trả lời (chậm, block UI) | **SSE Streaming** (`text/event-stream`): trả trạng thái tool + token chữ theo thời gian thực + hỗ trợ `AbortController` hủy giữa chừng |
| **Hiển thị UI** | Hộp `320px`, chỉ text thuần `<p>` | Markdown an toàn + **Rich Interactive Cards** (Job card, Application status list, CV Match card, Bảng so sánh ứng viên) + chế độ mở rộng Drawer (`360px ↔ 560px`) |
| **Ngữ cảnh trang (`pageContext`)** | Không có | Tự động nhận biết `currentJobId`, `currentApplicationId` từ URL để trả lời câu hỏi kiểu *"Job này có hợp với CV của tôi không?"* |
| **Phạm vi người dùng** | Chỉ gắn ở `MainLayout` (Guest/Student) | Có mặt trên cả `MainLayout`, `CompanyLayout` và `AdminLayout` với tool & quick prompt riêng theo role |
| **Lưu lịch sử & Truy vết** | Chỉ lưu tạm trong Redux memory | Lưu bền vững `chatbot_sessions` & `chatbot_messages` (kèm `blocks` JSONB và `tool_traces` JSONB) trong Supabase |

### Sơ đồ kiến trúc tổng thể

```mermaid
flowchart TD
    UI["ChatbotWidget (Frontend)\nSSE Client + Rich Cards + pageContext"] -->|"POST /api/chatbot/chat/stream\n(credentials: include)"| Route["chatbot.route.ts\n(extractUser cookie/Bearer)"]
    Route --> Guard["agent.guardrails.ts\nRate limit + Sanitize + RBAC Context"]
    Guard --> FastPath{"Câu hỏi FAQ\nđơn giản?"}
    FastPath -->|"Có (không cần DB)"| FAQ["FAQ Fast-Path\n(trả nhanh, 0 token)"]
    FastPath -->|"Không"| Orch["agent.orchestrator.ts\nReAct / Tool-Calling Loop (max 4 rounds)"]
    Orch --> Registry["tool.registry.ts\nLọc tool theo Role + Zod validate"]
    Registry --> Pub["public.tools.ts\nsearch_jobs, get_job_detail,\nsearch_companies"]
    Registry --> Stu["student.tools.ts\nget_my_applications, recommended_jobs,\nanalyze_cv_for_job, career_advice"]
    Registry --> Emp["employer.tools.ts\nsearch_my_applicants, compare_applicants,\nanalytics, matching_candidates"]
    Registry --> Rag["rag.tools.ts\nHybrid Retriever (Keyword + Embedding)"]
    Pub --> Svc["Existing Services\n(ES, Supabase, CV Scoring,\nRecommendations, Stats)"]
    Stu --> Svc
    Emp --> Svc
    Rag --> KB["Knowledge Base\n(FAQ + Hướng dẫn SEJobs/UIT)"]
    Svc -->|"Tóm tắt gọn cho LLM +\nStructured blocks cho UI"| Orch
    Orch -->|"SSE: tool_start, tool_end,\ndelta, blocks, suggestions, done"| UI
```

---

## 2. Tổng quan phạm vi thay đổi

| Phân hệ | Sửa file có sẵn | Tạo file mới | Ghi chú tái sử dụng |
| :--- | :--- | :--- | :--- |
| **Backend (`SEJOB_2.0_Backend`)** | `src/chatbot/chatbot.route.ts`<br>`src/chatbot/chatbot.handler.ts`<br>`src/chatbot/chatbot.types.ts`<br>`src/chatbot/chatbot.service.ts`<br>`src/chatbot/chatbot.faq.ts`<br>`src/utils/openai.ts`<br>`src/createApp.ts` (kiểm tra SSE/CORS)<br>`src/services/cv_scoring.service.ts` (tách helper)<br>`src/types/database.ts` | `src/chatbot/agent/agent.orchestrator.ts`<br>`src/chatbot/agent/agent.prompts.ts`<br>`src/chatbot/agent/agent.guardrails.ts`<br>`src/chatbot/tools/tool.registry.ts`<br>`src/chatbot/tools/public.tools.ts`<br>`src/chatbot/tools/student.tools.ts`<br>`src/chatbot/tools/employer.tools.ts`<br>`src/chatbot/tools/rag.tools.ts`<br>`src/chatbot/rag/knowledge.retriever.ts`<br>`src/chatbot/chatbot.repository.ts`<br>`src/db/migrations/014_create_chatbot_sessions.sql`<br>`src/__tests__/chatbot-agent.test.ts` | Giữ nguyên logic lõi của `jobs.service.ts`, `recommendation.service.ts`, `applications.service.ts`, `company_stats.service.ts`, `career_advice.service.ts`, `student.service.ts`. Riêng `cv_scoring.service.ts` hiện chỉ expose `scoreApplication(applicationId, forceRefresh)` nên cần tách thêm 1 helper `scoreStudentAgainstJob(userId, jobId)` để chấm thử trước khi sinh viên nộp đơn. |
| **Frontend (`SEJOB_2.0_Frontend`)** | `src/app/modules/services/chatbotService.jsx`<br>`src/app/modules/index.jsx`<br>`src/app/components/chatbot/ChatbotWidget.jsx`<br>`src/app/layouts/CompanyLayout/CompanyLayout.jsx`<br>`src/app/layouts/AdminLayout/AdminLayout.jsx`<br>`src/app/locales/en/translation.json`<br>`src/app/locales/vi/translation.json` | `src/app/modules/services/chatbotStream.js`<br>`src/app/components/chatbot/MessageContent.jsx`<br>`src/app/components/chatbot/ToolStatusBadge.jsx`<br>`src/app/components/chatbot/cards/ChatJobCards.jsx`<br>`src/app/components/chatbot/cards/ChatApplicationList.jsx`<br>`src/app/components/chatbot/cards/ChatCvMatchCard.jsx`<br>`src/app/components/chatbot/cards/ChatCandidateCompare.jsx` | Backend không cần cài thêm package nặng (`openai` v6.25.0 và `zod` v4.1.12 đã có sẵn). Frontend có thể cài thêm `react-markdown` hoặc viết renderer nhẹ ~50 dòng. |

---

## 3. Lộ trình triển khai chi tiết (10 bước)

### Bước 1: Chuẩn hóa Xác thực, RBAC, Model LLM & Types nền tảng (Backend) ✅ (Đã hoàn thành)

* **Mục đích (Bước này để làm gì?):**
  Đóng lỗ hổng đọc thiếu cookie `access_token` và chặn giả mạo `userRole` từ phía client; tách riêng cấu hình model LLM cho Agent (vì model coder mặc định hỗ trợ tool calling kém ổn định); thống nhất các kiểu dữ liệu (`AgentContext`, `ChatRichBlock`, `StreamEvent`) làm hợp đồng giao tiếp giữa Backend và Frontend.
* **File cần sửa / tạo mới:**
  * Sửa: `SEJOB_2.0_Backend/src/chatbot/chatbot.route.ts`
  * Sửa: `SEJOB_2.0_Backend/src/chatbot/chatbot.handler.ts`
  * Sửa: `SEJOB_2.0_Backend/src/chatbot/chatbot.types.ts`
  * Sửa: `SEJOB_2.0_Backend/src/utils/openai.ts`
  * Tham khảo (tái sử dụng): `SEJOB_2.0_Backend/src/middlewares/auth.middleware.ts` (`extractUser`)
* **Chi tiết kỹ thuật & Checklist:**
  - [x] Đổi middleware tùy chọn ở `chatbot.route.ts` sang `optionalChatbotAuth` đọc cả `Authorization: Bearer` lẫn cookie `access_token` (verify JWT + kiểm tra `users.is_active !== false`; fail-closed về Guest nếu thiếu/hết hạn/tài khoản bị khóa, không throw lỗi).
  - [x] Trong `chatbot.handler.ts`, **bỏ hoàn toàn** logic fallback sang `parsed.data.userRole`. Chỉ lấy `userId` và `role` từ `req.user` đã verify JWT qua `resolveChatbotRole()`; không có `req.user` thì ép về `role = "Guest"`. (Vẫn giữ field `userRole` tùy chọn trong schema Zod để tương thích ngược payload cũ nhưng không dùng cho phân quyền.)
  - [x] Thêm `pageContext` vào schema Zod (`{ currentJobId?: number; currentApplicationId?: number; path?: string }`) và `sessionId` (số nguyên dương tùy chọn).
  - [x] Trong `src/utils/openai.ts`, thêm `OPENROUTER_CHATBOT_MODEL`, `OPENAI_CHATBOT_MODEL`, và `getChatbotModel()` ưu tiên `process.env.CHATBOT_MODEL` (mặc định `openai/gpt-4o-mini` / `gpt-4o-mini`).
  - [x] Mở rộng `chatbot.types.ts` với:
    * `PageContext` & `AgentContext`: `{ userId?, role, companyId?, pageContext?, signal? }`
    * `ToolExecutionStatus` & `ToolTrace`: `{ toolName, label?, status: "running" | "success" | "error", durationMs, summary?, error? }`
    * `ChatRichBlock`: union type cho `job_cards`, `application_list`, `cv_match_card`, `candidate_comparison`, `skill_gap_card`
    * `StreamEvent`: `{ type: "tool_start" | "tool_end" | "delta" | "blocks" | "suggestions" | "done" | "error"; ... }`
    * `ChatbotSessionRecord`, `ChatbotMessageRecord`, `ChatResponseSource` (`"faq" | "ai" | "agent" | "fallback"`).
* **Ghi chú triển khai (2026-12-26):**
  * Các hàm mới exported: `optionalChatbotAuth` (`chatbot.route.ts`), `resolveChatbotRole` (`chatbot.handler.ts`), `getChatbotModel` (`src/utils/openai.ts`).
  * `chatbot.service.ts` đã chuyển sang gọi `getChatbotModel()` thay cho `getModel()`.
  * Lưu ý TypeScript `exactOptionalPropertyTypes: true`: dùng `delete req.user` thay vì gán `req.user = undefined`.
* **Tiêu chí hoàn thành:**
  Gửi request kèm cookie `access_token` nhận diện đúng `userId` & `role`; gửi request không token kèm body `userRole: "Employer"` vẫn bị ép về `"Guest"`; `pnpm build` (TypeScript) biên dịch sạch không lỗi.

---

### Bước 2: Thiết kế Database lưu lịch sử hội thoại & truy vết Agent (Migration — bản Full) ✅ (Đã hoàn thành)

* **Mục đích (Bước này để làm gì?):**
  Lưu bền vững phiên chat, nội dung tin nhắn, các khối dữ liệu rich UI (`blocks`) và lịch sử gọi tool (`tool_traces`) theo từng tài khoản để người dùng tải lại trang không mất lịch sử, đồng thời hỗ trợ debug/audit chất lượng Agent.
* **File cần sửa / tạo mới:**
  * Tạo mới: `SEJOB_2.0_Backend/src/db/migrations/014_create_chatbot_sessions.sql`
  * Tạo mới: `SEJOB_2.0_Backend/src/chatbot/chatbot.repository.ts`
  * Sửa: `SEJOB_2.0_Backend/src/types/database.ts`
  * Sửa: `SEJOB_2.0_Backend/messages.json` (thêm `CHATBOT_SESSION_NOT_FOUND`, `INVALID_CHATBOT_SESSION_ID`)
  * Sửa: `SEJOB_2.0_Backend/src/chatbot/chatbot.service.ts` (tích hợp persistence + CRUD session services)
  * Sửa: `SEJOB_2.0_Backend/src/chatbot/chatbot.handler.ts` & `src/chatbot/chatbot.route.ts` (thêm endpoints CRUD sessions)
* **Chi tiết kỹ thuật & Checklist:**
  - [x] Tạo bảng `chatbot_sessions` (`id BIGSERIAL`, `user_id BIGINT` FK `users.user_id ON DELETE CASCADE`, `role VARCHAR(20)`, `title VARCHAR(200)`, `created_at`, `updated_at`).
  - [x] Tạo bảng `chatbot_messages` (`id BIGSERIAL`, `session_id BIGINT` FK `chatbot_sessions.id ON DELETE CASCADE`, `role` check `'user'|'assistant'`, `content text`, `blocks jsonb default '[]'`, `tool_traces jsonb default '[]'`, `source varchar(30)`, `created_at`).
  - [x] Thêm index cho `chatbot_sessions(user_id, updated_at DESC)` và `chatbot_messages(session_id, created_at ASC)`.
  - [x] Viết `chatbot.repository.ts` với kiểm tra ownership bắt buộc (`eq("user_id", userId)`) trên mọi truy vấn đọc/cập nhật/xóa session (`listSessionsByUser`, `findSessionByIdForUser`, `createSession`, `touchSession`, `deleteSessionForUser`, `listMessagesBySession`, `appendMessage`).
  - [x] Thêm API: `GET /api/chatbot/sessions`, `GET /api/chatbot/sessions/:id/messages`, `DELETE /api/chatbot/sessions/:id` (yêu cầu `authenticate`).
  - [x] Cập nhật `src/types/database.ts` thêm định nghĩa bảng `chatbot_sessions` và `chatbot_messages`.
* **Ghi chú triển khai (2026-12-26):**
  * **Cần chạy migration thủ công trên Supabase:** `src/db/migrations/014_create_chatbot_sessions.sql`. Trong khi chờ áp dụng migration, `chatbot.service.ts` tự động suy giảm an toàn qua `isMissingSchemaError()` (trả `[]` cho `listUserSessions`, vẫn trả lời chat bình thường mà không crash).
  * `chat()` tự động tạo/xác minh session cho user đã đăng nhập, load lại tối đa 10 tin nhắn gần nhất từ DB nếu client không gửi `history`, **clone** response từ `faqCache` trước khi gắn `sessionId` để không rò rỉ `sessionId` giữa các user, và từ chối (`404 NotFoundError`) nếu user truyền `sessionId` không thuộc sở hữu của mình.
  * **Đã kiểm thử & verify:**
    * `pnpm build`: pass (0 lỗi TypeScript).
    * `pnpm test`: pass **6/6 test suites (54/54 tests)**, bao gồm suite mới `src/__tests__/chatbot-auth-and-sessions.test.ts` (16 tests cho RBAC, `getChatbotModel`, `optionalChatbotAuth`, anti-spoofing handlers, session ownership & graceful degradation). *(Lưu ý: `natural` v8 import ESM-only `afinn-165` nên test file stub `WordTokenizer`, `PorterStemmer`, `TfIdf`.)*
* **Tiêu chí hoàn thành:**
  Migration đã sẵn sàng để chạy trên Supabase; người dùng A không thể đọc hoặc xóa session của người dùng B (trả `404`/`403`); reload vẫn lấy lại được tin nhắn kèm `blocks` JSONB.

---

### Bước 3: Xây dựng RBAC Tool Registry, System Prompts & Guardrails (Backend) ✅ (Đã hoàn thành)

* **Mục đích (Bước này để làm gì?):**
  Tạo lớp kiểm soát trung tâm cho mọi tool mà AI được phép nhìn thấy và thực thi: lọc tool theo đúng `role`, validate nghiêm ngặt mọi tham số do LLM sinh ra bằng Zod, giới hạn tần suất gọi (rate limit) và phòng chống prompt injection / rò rỉ dữ liệu nhạy cảm.
* **File cần sửa / tạo mới:**
  * Tạo mới: `SEJOB_2.0_Backend/src/chatbot/tools/tool.registry.ts`
  * Tạo mới: `SEJOB_2.0_Backend/src/chatbot/agent/agent.guardrails.ts`
  * Tạo mới: `SEJOB_2.0_Backend/src/chatbot/agent/agent.prompts.ts`
* **Chi tiết kỹ thuật & Checklist:**
  - [x] Định nghĩa interface `AgentTool<TSchema>` gồm: `name`, `description`, `allowedRoles: UserRole[]`, `schema`, `parametersJsonSchema`, `labelVi`/`labelEn` (hiển thị trạng thái trên UI), và `execute(args, ctx): Promise<{ llmSummary: string; blocks?: ChatRichBlock[] }>`.
  - [x] Trong `tool.registry.ts`: viết `getOpenAIToolsForRole(role)` chỉ expose đúng những tool có `allowedRoles.includes(role)` và `executeTool(name, rawArgsJson, ctx)` kiểm tra lại RBAC lần 2 + `schema.safeParse` + `withTimeout` (fail-closed, không để LLM gọi vượt quyền dù prompt injection).
  - [x] Trong `agent.guardrails.ts`:
    * `sanitizeUserInput()`: lọc ký tự điều khiển và chặn độ dài input (`<= 1000` ký tự).
    * `checkRateLimit()` + `resetRateLimits()`: sliding-window rate limit theo `userId`/`ip` (`20` req/phút, `100` req/giờ).
    * Hằng số ngân sách: `MAX_TOOL_ROUNDS = 4`, `MAX_PARALLEL_TOOLS = 3`, `TOOL_TIMEOUT_MS = 10_000`.
    * `isDynamicDataIntent()`: phát hiện ý định truy vấn dữ liệu động/cá nhân (VI/EN) để bỏ qua FAQ fast-path.
    * `redactSensitiveText()`: che bearer token / password / secret trước khi đưa vào prompt LLM.
  - [x] Trong `agent.prompts.ts`: xây dựng `buildAgentSystemPrompt(ctx)` động theo `role` (`Guest`, `Student`, `Employer`, `Admin`) + chèn `pageContext` hiện tại + quy tắc grounding & bảo mật.
* **Tiêu chí hoàn thành:**
  Gọi `getOpenAIToolsForRole("Guest")` không chứa bất kỳ tool riêng tư nào; gọi `executeTool("search_my_applicants", ..., studentCtx)` bị từ chối rõ ràng và trả thông báo lỗi an toàn thay vì crash server.

---

### Bước 4: Cài đặt bộ Tools truy vấn dữ liệu thật theo từng vai trò (Backend) ✅ (Đã hoàn thành)

* **Mục đích (Bước này để làm gì?):**
  Kết nối SEBot với dữ liệu sống của hệ thống SEJOB bằng cách bọc lại các service nghiệp vụ hiện có, trả đồng thời **tóm tắt văn bản gọn** (cho LLM suy luận, tiết kiệm token) và **dữ liệu cấu trúc (`blocks`)** (cho Frontend render thẻ tương tác).
* **File cần sửa / tạo mới:**
  * Tạo mới: `SEJOB_2.0_Backend/src/chatbot/tools/public.tools.ts`
  * Tạo mới: `SEJOB_2.0_Backend/src/chatbot/tools/student.tools.ts`
  * Tạo mới: `SEJOB_2.0_Backend/src/chatbot/tools/employer.tools.ts`
  * Sửa (nhẹ): `SEJOB_2.0_Backend/src/services/cv_scoring.service.ts` (tách `scoreStudentAndJobCore` và thêm `scoreStudentAgainstJob(userId, jobId)`)
* **Chi tiết kỹ thuật & Checklist:**
  - [x] **`public.tools.ts`** (`allowedRoles: ["Guest", "Student", "Employer", "Admin"]`):
    * `search_jobs`: bọc `jobsService.list(...)` (Elasticsearch), hỗ trợ filter `keyword`, `location`, `minSalary`, tối đa 6 kết quả; trả kèm block `job_cards`.
    * `get_job_detail`: bọc `jobsService.findOne({ jobId })` (mặc định lấy `ctx.pageContext.currentJobId` nếu bỏ trống), trả tóm tắt JD + block `job_cards`.
    * `search_companies`: bọc `companyService.findAll(...)`, trả tóm tắt công ty, trạng thái xác minh và tech stack.
  - [x] **`student.tools.ts`** (`allowedRoles: ["Student"]`):
    * `get_my_applications`: bọc `ApplicationService.findAll({ user_id: ctx.userId, ... })`, trả trạng thái đơn ứng tuyển + block `application_list`.
    * `get_recommended_jobs`: bọc `RecommendationService.recommendJobsForStudent(ctx.userId, limit)`, trả danh sách kèm `% match` + block `job_cards`.
    * `analyze_cv_for_job`: kiểm tra nếu sinh viên đã nộp đơn vào `jobId` thì dùng `cvScoringService.scoreApplication(appId)`; nếu chưa nộp thì gọi helper mới `scoreStudentAgainstJob(ctx.userId, jobId)` để chấm thử theo profile/CV hiện có (không ghi vào DB); trả block `cv_match_card`.
    * `get_career_advice`: bọc `CareerAdviceService.generateAdvice(ctx.userId)`, trả phân tích mạnh/yếu & skill gaps + block `skill_gap_card`.
  - [x] **`employer.tools.ts`** (`allowedRoles: ["Employer", "Admin"]`):
    * Helper nội bộ `resolveEmployerCompanyId(ctx)` qua `companyRepository.findSummaryByUserId`; **fail-closed** nếu không tìm thấy công ty hoặc `job.company_id !== companyId`.
    * `search_my_applicants`: lọc đơn ứng tuyển thuộc đúng công ty theo `jobId`, `statuses`, `minScore`, `tag`, `keyword`.
    * `compare_applicants`: nhận mảng 2–4 `applicationIds` (xác minh tất cả thuộc đúng công ty, fail-closed nếu lẫn ID công ty khác), trả tóm tắt breakdown điểm AI + block `candidate_comparison`.
    * `get_recruitment_analytics`: bọc `companyStatsService.getAdvancedStats(...)` (lượt xem, tỷ lệ chuyển đổi, funnel, time-to-hire, lời mời).
    * `find_matching_candidates`: bọc `RecommendationService.findMatchingStudentsForJob(...)` (loại trừ đã ứng tuyển, tôn trọng cờ privacy `open_for_opportunities`).
  - [x] Đảm bảo mọi tool output `llmSummary` ngắn gọn để tránh phình context window.
* **Tiêu chí hoàn thành:**
  Unit test xác nhận `compare_applicants` từ chối ID ứng viên thuộc công ty khác; Student chỉ truy cập được tool của mình; mọi tool đều trả đúng schema `llmSummary` + `blocks`.

---

### Bước 5: Xây dựng Hybrid RAG Retriever cho Kiến thức Nền tảng & UIT (Backend) ✅ (Đã hoàn thành)

* **Mục đích (Bước này để làm gì?):**
  Thay thế cách so khớp TF-IDF cứng nhắc hiện tại bằng truy hồi lai (**keyword + ngữ nghĩa**) để câu hỏi diễn đạt khác chữ hoặc pha trộn tiếng Việt – tiếng Anh về quy trình SEJobs, duyệt tin, chấm điểm CV, quy định thực tập UIT vẫn tìm đúng tài liệu gốc.
* **File cần sửa / tạo mới:**
  * Sửa: `SEJOB_2.0_Backend/src/utils/openai.ts` (thêm `DEFAULT_EMBEDDING_MODEL`, `createEmbedding(text)`)
  * Tạo mới: `SEJOB_2.0_Backend/src/chatbot/rag/knowledge.retriever.ts`
  * Tạo mới: `SEJOB_2.0_Backend/src/chatbot/tools/rag.tools.ts`
* **Chi tiết kỹ thuật & Checklist:**
  - [x] Tích hợp kho tri thức từ `FAQ_DB` cộng thêm 5 tài liệu hướng dẫn chuyên biệt SEJobs/UIT (`guide-job-approval`, `guide-uit-google-login`, `guide-cv-scoring-weights`, `guide-invitations-auto-apply`, `guide-kanban-pipeline`).
  - [x] Xây dựng `knowledge.retriever.ts` thuần TypeScript (không import `natural` để tương thích Jest CJS) kết hợp 2 nguồn điểm:
    * **Lexical score** (chuẩn hóa bỏ dấu tiếng Việt + tokenize + weighted keyword/title/content).
    * **Semantic score** (cosine similarity từ `createEmbedding` kèm cache embedding in-memory theo tài liệu).
    * Hợp nhất xếp hạng bằng **Reciprocal Rank Fusion (RRF, `k = 60`)**, lọc theo `role`.
  - [x] Tự động fallback mượt về `lexical`-only nếu thiếu API embedding hoặc trong môi trường test.
  - [x] Tạo `rag.tools.ts` expose tool `search_platform_knowledge` cho mọi role.
* **Tiêu chí hoàn thành:**
  Unit test xác nhận câu hỏi tiếng Việt diễn đạt khác từ khóa (*"làm sao để tin tuyển dụng của công ty mình lên sóng ngay không cần chờ admin duyệt?"*) truy xuất đúng `guide-job-approval`, và tài liệu chỉ dành cho Employer bị lọc khỏi Guest.

---

### Bước 6: Xây dựng Agent Orchestrator & SSE Streaming Endpoint (Backend) ✅ (Đã hoàn thành)

* **Mục đích (Bước này để làm gì?):**
  Kết nối toàn bộ Guardrails, FAQ Fast-Path, Tool Registry và RAG thành một vòng lặp suy luận hoàn chỉnh có khả năng chạy nhiều tool song song và stream kết quả theo thời gian thực qua Server-Sent Events (SSE).
* **File cần sửa / tạo mới:**
  * Tạo mới: `SEJOB_2.0_Backend/src/chatbot/agent/agent.orchestrator.ts`
  * Sửa: `SEJOB_2.0_Backend/src/chatbot/chatbot.service.ts`
  * Sửa: `SEJOB_2.0_Backend/src/chatbot/chatbot.handler.ts`
  * Sửa: `SEJOB_2.0_Backend/src/chatbot/chatbot.route.ts`
* **Chi tiết kỹ thuật & Checklist:**
  - [x] **Giữ lớp FAQ Fast-Path thông minh (`tryFaqFastPath`):** Chỉ trả nhanh FAQ không cần LLM khi câu hỏi có điểm khớp cao **và** không chứa ý định truy vấn dữ liệu động (`isDynamicDataIntent`) hay `pageContext` (`currentJobId`, `currentApplicationId`).
  - [x] Trong `agent.orchestrator.ts` (`runAgent` + `createDefaultToolRegistry`):
    * Chạy vòng lặp tối đa `MAX_TOOL_ROUNDS = 4`.
    * Hỗ trợ cả `stream: true` (gom chunk `delta.tool_calls` theo index, emit `delta` ngay lập tức) và `stream: false`.
    * Thực thi song song tối đa `MAX_PARALLEL_TOOLS = 3` tool bằng `Promise.allSettled`, thu thập `blocks` + `toolTraces`, emit `tool_start`/`tool_end`, đẩy `role: "tool"` vào `messages` rồi lặp lại.
    * Khi chạm `MAX_TOOL_ROUNDS` mà chưa có văn bản cuối, gọi 1 lượt chốt không kèm `tools` để tổng hợp câu trả lời an toàn; xử lý mượt `AbortSignal`.
  - [x] Chuẩn hóa định dạng SSE event (`data: <JSON>\n\n`): `tool_start`, `tool_end`, `delta`, `blocks`, `suggestions`, `done`, `error`.
  - [x] Trong `chatbot.handler.ts` (`chatStream`): thiết lập header `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`, `res.flushHeaders()`, gắn `AbortController` với `req.on("close")`.
  - [x] Đăng ký `POST /api/chatbot/chat/stream` trong `chatbot.route.ts` kèm Swagger docs; giữ `POST /api/chatbot/chat` chạy cùng `runAgent` (non-streaming) để tương thích ngược.
* **Ghi chú triển khai & kiểm thử (2026-12-26):**
  * **Hoàn tất toàn bộ Backend (Bước 1 → Bước 6).** Tiếp theo sẽ triển khai Frontend ở Bước 7 → Bước 9.
  * `src/__tests__/chatbot-agent.test.ts` (12 tests): kiểm tra guardrails, rate limit, RBAC ToolRegistry, fail-closed execution, Zod error handling, `pageContext` prompt injection, Hybrid RAG lexical fallback & role filter, `compare_applicants` cross-company denial, `runAgent` streaming tool round và `MAX_TOOL_ROUNDS` safety stop.
  * **Kết quả verify:**
    * `pnpm build`: **Pass** (0 lỗi TypeScript).
    * `pnpm test`: **Pass** (**7/7 test suites, 66/66 tests**).
* **Tiêu chí hoàn thành:**
  Test `curl -N -X POST .../api/chatbot/chat/stream` thấy đúng thứ tự `tool_start → tool_end → delta... → blocks → done`; ngắt kết nối client làm backend hủy stream sạch (không leak handle).

---

### Bước 7: Xây dựng SSE Stream Client & Nâng cấp Redux Store (Frontend)

* **Mục đích (Bước này để làm gì?):**
  Vì Axios trong trình duyệt không đọc SSE stream từng chunk mượt như `fetch` API, cần tách riêng helper `chatbotStream.js` dùng `fetch` + `ReadableStream` + `AbortController`, sau đó cập nhật Redux slice theo thời gian thực để UI mượt như ChatGPT.
* **File cần sửa / tạo mới:**
  * Tạo mới: `SEJOB_2.0_Frontend/src/app/modules/services/chatbotStream.js`
  * Sửa: `SEJOB_2.0_Frontend/src/app/modules/services/chatbotService.jsx`
  * Sửa: `SEJOB_2.0_Frontend/src/app/modules/index.jsx`
* **Chi tiết kỹ thuật & Checklist:**
  - [ ] Trong `chatbotStream.js`:
    * Dùng `baseURL` đồng bộ với `AxiosInstance.jsx` (`PUBLIC_ENPOINT` / `BE_ENPOINT`).
    * Gọi `fetch(`${baseURL}/api/chatbot/chat/stream`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "ngrok-skip-browser-warning": "69420" }, body, signal })`.
    * Parse buffer theo dấu `\n\n` (xử lý an toàn trường hợp 1 dòng JSON bị cắt giữa 2 TCP chunks).
    * Gọi callback `onEvent(parsedEvent)` cho từng SSE frame.
  - [ ] Trong `chatbotService.jsx`:
    * Thêm state: `isStreaming`, `activeTools: []` (mảng nhãn tool đang chạy), `sessionId`, `sessions`, `error`.
    * Thêm reducers: `startAssistantMessage`, `appendMessageToken`, `setMessageBlocks`, `setToolTrace`, `setActiveTool`, `clearActiveTool`, `finishStreaming`, `abortStreaming`.
    * Tạo action/thunk `sendAgentMessageStream(...)` quản lý `AbortController` hiện tại và hàm `stopAgentStream()`.
    * (Nếu làm Bước 2) thêm thunks `fetchChatSessions`, `loadSessionMessages`, `deleteChatSession`.
  - [ ] Re-export toàn bộ action/thunk mới trong `src/app/modules/index.jsx`.
* **Tiêu chí hoàn thành:**
  Gửi tin nhắn từ Frontend nhận token chữ chạy dần lên Redux state mà không chớp nháy toàn danh sách; bấm dừng gọi `abort()` hủy ngay request HTTP.

---

### Bước 8: Xây dựng Rich UI Cards & Markdown Renderer (Frontend)

* **Mục đích (Bước này để làm gì?):**
  Biến phản hồi khô khan dạng text thuần thành giao diện trợ lý hiện đại: đọc được Markdown (in đậm, bullet, code inline, link), thấy rõ bot đang dùng tool gì, và tương tác trực tiếp với kết quả thật (bấm xem Job, xem điểm khớp CV, so sánh ứng viên).
* **File cần sửa / tạo mới:**
  * Tạo mới: `SEJOB_2.0_Frontend/src/app/components/chatbot/MessageContent.jsx`
  * Tạo mới: `SEJOB_2.0_Frontend/src/app/components/chatbot/ToolStatusBadge.jsx`
  * Tạo mới: `SEJOB_2.0_Frontend/src/app/components/chatbot/cards/ChatJobCards.jsx`
  * Tạo mới: `SEJOB_2.0_Frontend/src/app/components/chatbot/cards/ChatApplicationList.jsx`
  * Tạo mới: `SEJOB_2.0_Frontend/src/app/components/chatbot/cards/ChatCvMatchCard.jsx`
  * Tạo mới: `SEJOB_2.0_Frontend/src/app/components/chatbot/cards/ChatCandidateCompare.jsx`
* **Chi tiết kỹ thuật & Checklist:**
  - [ ] `MessageContent.jsx`: render Markdown an toàn (chống XSS, không dùng `dangerouslySetInnerHTML` thô) cho đoạn văn, danh sách, bold, link nội bộ.
  - [ ] `ToolStatusBadge.jsx`: hiển thị spinner + nhãn tiếng Việt/Anh tương ứng tool đang chạy (ví dụ: *"Đang tìm việc làm phù hợp..."*, *"Đang đối chiếu CV với JD..."*). Sau khi xong cho phép bấm xem tóm tắt tool đã dùng (collapsible trace).
  - [ ] `ChatJobCards.jsx`: card gọn hiển thị title, công ty, lương, địa điểm, `% match` (nếu có); nút **"Xem chi tiết"** (`/job?id=...`) và nút hành động nhanh **"Phân tích với CV của tôi"**.
  - [ ] `ChatApplicationList.jsx`: danh sách đơn ứng tuyển của Student kèm badge trạng thái (`Applied`, `Viewed`, `Shortlisted`, `Interview_Scheduled`, `Offered`, ...).
  - [ ] `ChatCvMatchCard.jsx`: hiển thị điểm tổng (`score%`), các kỹ năng khớp (`matched_skills`), kỹ năng còn thiếu (`missing_requirements`), gợi ý cải thiện ngắn.
  - [ ] `ChatCandidateCompare.jsx`: bảng so sánh gọn 2–4 ứng viên cho Employer theo từng tiêu chí điểm AI + link mở trực tiếp `/applicants/:id`.
* **Tiêu chí hoàn thành:**
  Mỗi loại `ChatRichBlock` render đẹp, không tràn khung, click điều hướng đúng route bên trong React Router và không crash khi thiếu trường dữ liệu tùy chọn.

---

### Bước 9: Nâng cấp `ChatbotWidget`, gắn `pageContext` & mở rộng sang Employer/Admin Layouts (Frontend)

* **Mục đích (Bước này để làm gì?):**
  Tích hợp trải nghiệm streaming + rich cards vào widget chính, cho phép mở rộng khung chat khi xem bảng so sánh, tự hiểu người dùng đang đứng ở trang nào, và đưa SEBot đến tay **Employer** lẫn **Admin** (trước đây bị thiếu).
* **File cần sửa / tạo mới:**
  * Sửa: `SEJOB_2.0_Frontend/src/app/components/chatbot/ChatbotWidget.jsx`
  * Sửa: `SEJOB_2.0_Frontend/src/app/layouts/CompanyLayout/CompanyLayout.jsx`
  * Sửa: `SEJOB_2.0_Frontend/src/app/layouts/AdminLayout/AdminLayout.jsx`
  * Sửa: `SEJOB_2.0_Frontend/src/app/locales/en/translation.json`
  * Sửa: `SEJOB_2.0_Frontend/src/app/locales/vi/translation.json`
* **Chi tiết kỹ thuật & Checklist:**
  - [ ] Bổ sung nút **Expand / Collapse Drawer** chuyển mượt giữa `360px` và `560px` (rộng hơn khi hiển thị bảng so sánh ứng viên hoặc job cards).
  - [ ] Tự động trích xuất `pageContext` từ `useLocation()` và `URLSearchParams`/`useParams()`:
    * Trang `/job?id=123` → `{ currentJobId: 123, path: "/job" }`
    * Trang `/applicants/45` → `{ currentApplicationId: 45, path: "/applicants/45" }`
  - [ ] Đổi nút Send thành nút **Stop Generating** khi `isStreaming === true`; thêm nút **New Chat** (xóa hội thoại / tạo session mới) và (nếu bật Bước 2) drawer xem lịch sử session.
  - [ ] Hiển thị quick prompts gợi ý khác nhau theo `userRole` (Student: *"Gợi ý job hợp CV của tôi"*, *"Đơn ứng tuyển của tôi tới đâu rồi?"*; Employer: *"Top 5 ứng viên điểm AI cao nhất"*, *"Thống kê tuyển dụng 30 ngày qua"*).
  - [ ] Mount `<ChatbotWidget />` vào `CompanyLayout.jsx` và `AdminLayout.jsx` (kiểm tra vị trí `bottom-* right-*` không đè lên `<ChatManager />`).
  - [ ] Bổ sung các khóa i18n cho VI/EN trong `translation.json`.
* **Tiêu chí hoàn thành:**
  Cả 3 giao diện (`Student`, `Employer`, `Admin`) đều mở được SEBot, không đè UI chat 1-1; đang ở trang chi tiết Job hỏi *"Job này có hợp với mình không?"* bot tự hiểu đúng `jobId` mà không cần người dùng nhập.

---

### Bước 10: Kiểm thử Bảo mật (RBAC), Tích hợp & Đánh giá Chất lượng (Testing & Evaluation)

* **Mục đích (Bước này để làm gì?):**
  Chứng minh hệ thống an toàn (không rò rỉ dữ liệu chéo công ty/sinh viên), ổn định khi dịch vụ ngoài lỗi, và có số liệu thực chứng về mức cải tiến so với SEBot cũ để đưa vào báo cáo đồ án / demo.
* **File cần sửa / tạo mới:**
  * Tạo mới: `SEJOB_2.0_Backend/src/__tests__/chatbot-agent.test.ts`
* **Chi tiết kỹ thuật & Checklist:**
  - [ ] **Automated tests (Jest):**
    * RBAC: Guest bị chặn khỏi student/employer tools; Student bị chặn khỏi employer tools; Employer A không truy vấn/so sánh được đơn của Employer B.
    * Cookie auth: request có cookie `access_token` hợp lệ được nhận đúng `userId`/`role`; body `userRole` giả mạo bị bỏ qua.
    * Guardrails: input quá dài, rate limit vượt ngưỡng, LLM trả tham số sai schema Zod đều được xử lý an toàn.
    * Loop safety: giả lập LLM gọi tool liên tục quá `MAX_TOOL_ROUNDS` phải tự dừng và trả fallback lịch sự.
    * Tool error isolation: 1 tool lỗi/timeout (ví dụ ES chết) không làm crash cả lượt stream.
  - [ ] **Kiểm thử E2E thủ công theo vai trò:**
    * Guest: tìm job thật, hỏi chính sách nền tảng (RAG).
    * Student: xem đơn ứng tuyển, gợi ý việc, chấm thử CV với job đang mở (`pageContext`), nhận career advice.
    * Employer: lọc top ứng viên, so sánh 2–3 ứng viên (render bảng `ChatCandidateCompare`), xem thống kê phễu tuyển dụng.
  - [ ] **Đo đạc so sánh Trước vs Sau (ghi vào báo cáo):**
    * TTFT (Time To First Token) của Streaming vs non-streaming cũ.
    * Tỷ lệ trả lời đúng dữ liệu thực (trên bộ 15–20 câu hỏi test).
    * Tỷ lệ hallucination (bịa job / bịa mức lương / bịa trạng thái đơn).
* **Tiêu chí hoàn thành:**
  `pnpm test` xanh toàn bộ test suite mới & cũ; checklist E2E pass trên cả 3 vai trò; có bảng số liệu benchmark rõ ràng.

---

## 4. Đề xuất chia Milestone & Lưu ý kỹ thuật quan trọng

### Chia Milestone để làm cuốn chiếu, dễ test
* **Milestone 1 (MVP ấn tượng — ưu tiên làm trước):** **Bước 1 → Bước 3 → Bước 4 → Bước 6 → Bước 7 → Bước 8 → Bước 9**
  *(Có ngay Agentic Tool Calling thật + RBAC chuẩn + SSE Streaming + Rich Cards cho Student & Employer mà chưa cần đổi schema DB.)*
* **Milestone 2 (Bản Full hoàn chỉnh):** **Bước 2 → Bước 5 → Bước 10**
  *(Hoàn thiện lưu lịch sử DB, Hybrid RAG với embedding, và bộ test/benchmark đầy đủ.)*

### Lưu ý kỹ thuật dễ gặp lỗi
1. **Model hỗ trợ Tool Calling:** `qwen/qwen-2.5-coder-32b-instruct` (mặc định trong `src/utils/openai.ts`) hay trả sai JSON `tool_calls` ở chế độ streaming. Nên đặt biến môi trường riêng `CHATBOT_MODEL` (ví dụ `openai/gpt-4o-mini` hoặc `google/gemini-2.5-flash`).
2. **SSE buffering khi deploy / qua proxy:** Luôn trả header `X-Accel-Buffering: no` và `Cache-Control: no-cache, no-transform`; kiểm tra proxy (Nginx/Render/Vercel/ngrok) không gộp response.
3. **Cookie xác thực khi dùng `fetch`:** Phải truyền `credentials: "include"` trong `chatbotStream.js` và kiểm tra CORS backend (`credentials: true`, origin nằm trong `allowedOrigins` ở `createApp.ts`).
4. **Cắt gọn kết quả tool:** Không trả nguyên JSON object từ Supabase/Elasticsearch vào lịch sử `role: "tool"` — chỉ giữ tóm tắt cô đọng trong `llmSummary`, còn dữ liệu đầy đủ để render giao diện gửi riêng qua kênh `blocks` của SSE.
5. **Chú ý bảo mật phụ kèm theo:** Trong lúc tích hợp, có thể lưu ý lỗi `IDOR` đã phát hiện ở `src/websockets/chat.socket.ts` (chat 1-1 giữa user và company) — đây là hệ thống riêng với SEBot nhưng nên tách task xử lý để toàn bộ mảng chat an toàn.
