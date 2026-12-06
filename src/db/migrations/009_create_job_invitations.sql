CREATE TABLE IF NOT EXISTS job_invitations (
    id SERIAL PRIMARY KEY,
    job_id INT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    company_id INT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    employer_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    student_user_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    message TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
    responded_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Prevent duplicate active/accepted invitations for the same job & student
CREATE UNIQUE INDEX IF NOT EXISTS uq_job_invitations_active
    ON job_invitations(job_id, student_user_id)
    WHERE status IN ('pending', 'accepted');

-- Indexes for common query patterns
CREATE INDEX IF NOT EXISTS idx_job_invitations_job_id ON job_invitations(job_id);
CREATE INDEX IF NOT EXISTS idx_job_invitations_company_id ON job_invitations(company_id);
CREATE INDEX IF NOT EXISTS idx_job_invitations_student_user_id ON job_invitations(student_user_id);
CREATE INDEX IF NOT EXISTS idx_job_invitations_status ON job_invitations(status);

COMMENT ON TABLE job_invitations IS 'Stores job invitations sent by employers to recommended/potential student candidates';
