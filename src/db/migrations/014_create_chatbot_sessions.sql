-- Persistent AI chatbot (SEBot) sessions, messages, rich UI blocks, and tool execution traces.

CREATE TABLE IF NOT EXISTS chatbot_sessions (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    role VARCHAR(20) NOT NULL DEFAULT 'Student' CHECK (role IN ('Guest', 'Student', 'Employer', 'Admin')),
    title VARCHAR(200) NOT NULL DEFAULT 'Cuộc trò chuyện mới',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chatbot_messages (
    id BIGSERIAL PRIMARY KEY,
    session_id BIGINT NOT NULL REFERENCES chatbot_sessions(id) ON DELETE CASCADE,
    role VARCHAR(20) NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL CHECK (char_length(content) >= 1),
    blocks JSONB NOT NULL DEFAULT '[]'::jsonb,
    tool_traces JSONB NOT NULL DEFAULT '[]'::jsonb,
    source VARCHAR(30),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chatbot_sessions_user_updated
    ON chatbot_sessions(user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_chatbot_messages_session_created
    ON chatbot_messages(session_id, created_at ASC);

COMMENT ON TABLE chatbot_sessions IS 'Per-user SEBot AI assistant conversation sessions';
COMMENT ON TABLE chatbot_messages IS 'Messages belonging to a SEBot session, including structured UI blocks and agent tool traces';
