/**
 * Test-process environment defaults. This module MUST be imported before
 * AppModule so the values are present when ConfigModule.forRoot() loads
 * process.env at import time (dotenv never overrides keys that are already
 * set, so forcing them here also keeps the suite deterministic across
 * machines regardless of any local .env).
 *
 * - Auth/quote secrets are forced so signing and verification always use the
 *   same values within the test process.
 * - Rate limits are widened so shared buckets (keyed per IP — supertest is
 *   always 127.0.0.1) cannot flake the suite; the login tier stays at 2 on
 *   purpose because the 429 envelope test exhausts it.
 */
export {};

process.env.JWT_ACCESS_SECRET = "test-access-secret";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
process.env.QUOTE_SECRET = "test-quote-secret";
process.env.RATE_LIMIT_STD_MAX = "10000";
process.env.RATE_LIMIT_OTP_MAX = "100";
process.env.RATE_LIMIT_VERIFY_MAX = "100";
process.env.RATE_LIMIT_LOGIN_MAX = "2";
