-- application_status_details is now an append-only history: every status change inserts a new row
-- (ApplicationService.update) instead of overwriting the latest one. Readers that need the current
-- details already take the newest row by created_at.
CREATE INDEX IF NOT EXISTS idx_application_status_details_app_created
    ON application_status_details(application_id, created_at);

-- Time-to-hire and the cumulative funnel need when each status was first reached.
CREATE INDEX IF NOT EXISTS idx_application_status_details_status
    ON application_status_details(status);
