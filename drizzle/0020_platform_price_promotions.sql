CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
CREATE TABLE "platform_price_promotions" (
	"id" text PRIMARY KEY NOT NULL,
	"target" text NOT NULL,
	"label" text NOT NULL,
	"promo_price_baht" integer NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"created_by" text NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_price_promotions_target_known" CHECK ("platform_price_promotions"."target" IN ('vip_monthly', 'vip_yearly', 'day_pass')),
	CONSTRAINT "platform_price_promotions_label_length" CHECK (char_length(btrim("platform_price_promotions"."label")) BETWEEN 1 AND 60),
	CONSTRAINT "platform_price_promotions_price_range" CHECK ("platform_price_promotions"."promo_price_baht" BETWEEN 1 AND 1000000),
	CONSTRAINT "platform_price_promotions_ends_after_start" CHECK ("platform_price_promotions"."ends_at" > "platform_price_promotions"."starts_at"),
	CONSTRAINT "platform_price_promotions_cancel_has_actor" CHECK (("platform_price_promotions"."cancelled_at" IS NULL) = ("platform_price_promotions"."cancelled_by" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "platform_price_promotions" ADD CONSTRAINT "platform_price_promotions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_price_promotions" ADD CONSTRAINT "platform_price_promotions_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_price_promotions_target_window_idx" ON "platform_price_promotions" USING btree ("target","ends_at");--> statement-breakpoint
-- ห้ามช่วงซ้อนของเป้าหมายเดียวกัน บังคับที่ฐาน ไม่ใช่แค่ในแอป · ช่วงเป็น [เริ่ม, สิ้นสุด) · แถวที่ยกเลิกแล้วไม่นับ
ALTER TABLE "platform_price_promotions" ADD CONSTRAINT "platform_price_promotions_no_overlap"
  EXCLUDE USING gist ("target" WITH =, tstzrange("starts_at", "ends_at", '[)') WITH &&) WHERE ("cancelled_at" IS NULL);
