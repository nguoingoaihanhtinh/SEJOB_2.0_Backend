// Runs before every test file. Dummy values are set before src/config/env.ts loads .env, and dotenv never
// overrides variables that already exist, so unit tests can never reach the real Supabase project.
process.env.NODE_ENV = "test";
process.env.SUPABASE_URL = "http://localhost:54321";
process.env.SUPABASE_ANON_KEY = "test-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
process.env.JWT_SECRET = "test-jwt-secret-for-unit-tests-only-0123456789";
process.env.FRONTEND_URL = "https://sejobs.example";
process.env.GOOGLE_CLIENT_ID = "test-client-id.apps.googleusercontent.com";
delete process.env.GOOGLE_ALLOWED_HD;
delete process.env.MAX_DAILY_INVITATIONS_PER_COMPANY;
