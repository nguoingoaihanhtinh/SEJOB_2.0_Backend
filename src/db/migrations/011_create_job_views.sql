-- One row per counted view of a job page (POST /api/jobs/:id/views).
-- Repeat views by the same viewer within a short window are not stored (see job_views.service.ts).
CREATE TABLE IF NOT EXISTS job_views (
    id BIGSERIAL PRIMARY KEY,
    job_id INT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    viewer_user_id INT REFERENCES users(user_id) ON DELETE SET NULL,
    ip_hash VARCHAR(64),        -- salted SHA-256 of the client IP, never the raw IP
    session_key VARCHAR(64),    -- optional anonymous key sent by the client
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_job_views_job_id_created_at ON job_views(job_id, created_at);
CREATE INDEX IF NOT EXISTS idx_job_views_viewer_recent ON job_views(job_id, viewer_user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_job_views_ip_recent ON job_views(job_id, ip_hash, created_at);

COMMENT ON TABLE job_views IS 'Job page views used for recruitment analytics (views and view-to-apply rate)';
