CREATE TABLE "platform_prices" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"amount_baht" integer NOT NULL,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_prices_key_known" CHECK ("platform_prices"."key" IN ('vip_monthly', 'vip_yearly', 'day_pass')),
	CONSTRAINT "platform_prices_amount_range" CHECK ("platform_prices"."amount_baht" BETWEEN 1 AND 1000000)
);
--> statement-breakpoint
ALTER TABLE "platform_prices" ADD CONSTRAINT "platform_prices_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "platform_prices_key_unique" ON "platform_prices" USING btree ("key");--> statement-breakpoint
-- ค่าตั้งต้น = ราคาที่ ADR 0011 อนุมัติและ src/lib/pricing.ts ถืออยู่ ณ 065bea7 · เทสต์ platform-pricing.test.ts เฝ้าให้สามเลขนี้ตรงกับ seededPriceBook
INSERT INTO "platform_prices" ("id", "key", "amount_baht") VALUES
  ('price_vip_monthly', 'vip_monthly', 1170),
  ('price_vip_yearly', 'vip_yearly', 10440),
  ('price_day_pass', 'day_pass', 49);
--> statement-breakpoint
INSERT INTO "audit_events" ("id", "organization_id", "actor_id", "event_type", "resource_type", "resource_id", "metadata") VALUES
  ('audit_seed_0019_platform_prices', NULL, NULL, 'price.seeded_by_migration', 'platform_price', 'all',
   '{"reason":"ค่าตั้งต้นจากราคาที่ ADR 0011 อนุมัติ","before":null,"after":{"vip_monthly":1170,"vip_yearly":10440,"day_pass":49}}'::jsonb);
