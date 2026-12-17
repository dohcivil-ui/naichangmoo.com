-- better-auth 1.7.7 no longer writes accounts.issuer (it went back to looking members up by
-- provider_id + account_id), so with NOT NULL every new sign-up failed with "null value in column
-- issuer". Dropping the constraint touches no rows and keeps every existing issuer value, so a
-- rollback to 1.7.1 only needs the NULL rows filled in again (docs/plans/2026-12-17-magic-link-sign-in.md).
ALTER TABLE "accounts" ALTER COLUMN "issuer" DROP NOT NULL;