-- Employer-side notes and tags on applications (Kanban / applicant details).

-- Free-form tags chosen by the employer, e.g. {'strong react', 'call back'}.
ALTER TABLE applications
    ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_applications_tags ON applications USING GIN (tags);

-- Internal notes: visible to the company's users only, never to the student.
CREATE TABLE IF NOT EXISTS application_notes (
    id BIGSERIAL PRIMARY KEY,
    application_id INT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    company_id INT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    author_user_id INT REFERENCES users(user_id) ON DELETE SET NULL,
    content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_application_notes_application ON application_notes(application_id, created_at);
CREATE INDEX IF NOT EXISTS idx_application_notes_company ON application_notes(company_id);

COMMENT ON TABLE application_notes IS 'Internal employer notes on an application; never shown to the student';
