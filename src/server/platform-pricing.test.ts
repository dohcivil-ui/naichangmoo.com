import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PRICE_KEYS, seededPriceBook } from "@/lib/pricing";

/**
 * IP-085 / ADR 0027. ประตูเดียวของราคา — สามเรื่องที่ต้องไม่พังเงียบ:
 * 1. ค่าตั้งต้นใน SQL ของ migration 0019 ต้องเท่ากับ `seededPriceBook` (ซึ่งเท่ากับราคาที่ ADR 0011 อนุมัติ)
 * 2. อ่านไม่ได้หรือข้อมูลไม่ครบ → unavailable ไม่ถอยไปใช้ค่าใน source
 * 3. คำขอที่ผิดตั้งแต่ต้นถูกปฏิเสธก่อนแตะฐาน
 */

const getDb = vi.fn();
vi.mock("@/db", () => ({ getDb: () => getDb() }));

const DRIZZLE = join(process.cwd(), "drizzle");

function migrationSql(prefix: string): string {
  const file = readdirSync(DRIZZLE).find((name) => name.startsWith(prefix) && name.endsWith(".sql"));
  if (!file) throw new Error(`ไม่พบ migration ${prefix}`);
  return readFileSync(join(DRIZZLE, file), "utf8");
}

/**
 * select().from()[.where().orderBy()] แล้ว await ได้ — รูปเดียวกับที่ readPriceBook เรียก
 * คำถามแรกคืนแถวราคา คำถามถัดไป (ช่วงลดราคา) คืน `promotions`
 */
function dbReturning(rows: unknown[], promotions: unknown[] = []) {
  let calls = 0;
  const chain = {
    select: () => chain,
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(calls++ === 0 ? rows : promotions).then(resolve, reject)
  };
  return chain;
}

describe("ค่าตั้งต้นใน migration 0019 ตรงกับราคาที่อนุมัติ", () => {
  const sql = migrationSql("0019_");

  it("แถวราคาทั้งสามใน SQL เท่ากับ seededPriceBook ทุกตัว", () => {
    const seeded = Object.fromEntries(
      [...sql.matchAll(/\('price_([a-z_]+)', '([a-z_]+)', (\d+)\)/g)].map((match) => {
        expect(match[1]).toBe(match[2]);
        return [match[2], Number(match[3])];
      })
    );
    expect(Object.keys(seeded).sort()).toEqual([...PRICE_KEYS].sort());
    expect(seeded).toEqual(seededPriceBook);
  });

  it("แถวบันทึกของ seed บอกตัวเลขชุดเดียวกัน", () => {
    const match = /'(\{"reason":[\s\S]*?\})'::jsonb/.exec(sql);
    expect(match).not.toBeNull();
    const metadata = JSON.parse(match![1]) as { before: unknown; after: unknown };
    expect(metadata.before).toBeNull();
    expect(metadata.after).toEqual(seededPriceBook);
  });
});

describe("readPriceBook fails closed", () => {
  beforeEach(() => {
    vi.resetModules();
    getDb.mockReset();
  });

  it("returns unavailable when the database cannot be opened", async () => {
    getDb.mockImplementation(() => {
      throw new Error("connection refused");
    });
    const { readPriceBook } = await import("@/server/platform-pricing");
    await expect(readPriceBook()).resolves.toEqual({ ok: false, reason: "unavailable" });
  });

  it("returns unavailable when a row is missing rather than pricing it at zero", async () => {
    getDb.mockReturnValue(
      dbReturning([
        { key: "vip_monthly", amountBaht: 1170 },
        { key: "vip_yearly", amountBaht: 10440 }
      ])
    );
    const { readPriceBook } = await import("@/server/platform-pricing");
    await expect(readPriceBook()).resolves.toEqual({ ok: false, reason: "unavailable" });
  });

  it("returns unavailable when a stored amount is out of range", async () => {
    getDb.mockReturnValue(
      dbReturning([
        { key: "vip_monthly", amountBaht: 0 },
        { key: "vip_yearly", amountBaht: 10440 },
        { key: "day_pass", amountBaht: 49 }
      ])
    );
    const { readPriceBook } = await import("@/server/platform-pricing");
    await expect(readPriceBook()).resolves.toEqual({ ok: false, reason: "unavailable" });
  });

  it("returns the book when all three rows are present and valid", async () => {
    getDb.mockReturnValue(
      dbReturning([
        { key: "day_pass", amountBaht: 49 },
        { key: "vip_monthly", amountBaht: 1171 },
        { key: "vip_yearly", amountBaht: 10440 }
      ])
    );
    const { readPriceBook } = await import("@/server/platform-pricing");
    await expect(readPriceBook()).resolves.toEqual({
      ok: true,
      book: { vip_monthly: 1171, vip_yearly: 10440, day_pass: 49 },
      promotions: []
    });
  });
});

describe("setPrice refuses before touching the database", () => {
  beforeEach(() => {
    vi.resetModules();
    getDb.mockReset();
  });

  it("refuses a reason shorter than four characters", async () => {
    const { setPrice } = await import("@/server/platform-pricing");
    await expect(setPrice({ key: "vip_monthly", amountBaht: 1200, reason: " ab ", actorId: "u1" })).resolves.toEqual({
      ok: false,
      reason: "reason_required"
    });
    expect(getDb).not.toHaveBeenCalled();
  });

  it("refuses an unknown price key", async () => {
    const { setPrice } = await import("@/server/platform-pricing");
    await expect(setPrice({ key: "lifetime", amountBaht: 1200, reason: "ทดสอบเหตุผล", actorId: "u1" })).resolves.toEqual({
      ok: false,
      reason: "unknown_price"
    });
    expect(getDb).not.toHaveBeenCalled();
  });
});

describe("ข้อห้ามช่วงซ้อนอยู่ใน SQL ของ migration 0020", () => {
  // drizzle เขียน exclusion constraint ไม่ได้ ถ้ามีคน regenerate ไฟล์นี้ ข้อห้ามจะหายเงียบ ๆ
  const sql = migrationSql("0020_");

  it("สร้าง btree_gist ก่อนใช้", () => {
    expect(sql).toMatch(/CREATE EXTENSION IF NOT EXISTS btree_gist/);
    expect(sql.indexOf("btree_gist")).toBeLessThan(sql.indexOf("EXCLUDE USING gist"));
  });

  it("ห้ามช่วงซ้อนของรายการเดียวกัน ไม่นับแถวที่ยกเลิกแล้ว", () => {
    expect(sql).toContain('"platform_price_promotions_no_overlap"');
    expect(sql).toMatch(/EXCLUDE USING gist \("target" WITH =, tstzrange\("starts_at", "ends_at", '\[\)'\) WITH &&\)/);
    expect(sql).toMatch(/WHERE \("cancelled_at" IS NULL\)/);
  });

  it("บังคับว่ามีวันสิ้นสุดและจบหลังเริ่ม", () => {
    expect(sql).toMatch(/"ends_at" timestamp with time zone NOT NULL/);
    expect(sql).toMatch(/"platform_price_promotions"\."ends_at" > "platform_price_promotions"\."starts_at"/);
  });
});

describe("createPromotion refuses before touching the database", () => {
  const now = new Date("2026-12-17T05:00:00.000Z");
  const valid = {
    target: "vip_yearly",
    label: "ราคาช่วงปีใหม่",
    promoPriceBaht: 8900,
    startsOn: "2026-12-20",
    endsOn: "2026-12-31",
    reason: "ทดสอบเหตุผล",
    actorId: "u1",
    now
  };

  beforeEach(() => {
    vi.resetModules();
    getDb.mockReset();
  });

  it.each([
    [{ reason: "ab" }, "reason_required"],
    [{ target: "lifetime" }, "invalid_target"],
    [{ target: "day_pass" }, "target_not_supported"],
    [{ label: "   " }, "invalid_label"],
    [{ label: "ก".repeat(61) }, "invalid_label"],
    [{ promoPriceBaht: 0 }, "invalid_amount"],
    [{ promoPriceBaht: 99.5 }, "invalid_amount"],
    [{ startsOn: "2026-12-31", endsOn: "2026-12-20" }, "invalid_window"],
    [{ startsOn: "2026-12-16" }, "starts_in_past"],
    [{ startsOn: "2027-01-01", endsOn: "2028-01-02" }, "window_too_long"]
  ])("%o → %s", async (override, reason) => {
    const { createPromotion } = await import("@/server/platform-pricing");
    await expect(createPromotion({ ...valid, ...override })).resolves.toEqual({ ok: false, reason });
    expect(getDb).not.toHaveBeenCalled();
  });

  it("refuses a short reason on cancel before touching the database", async () => {
    const { cancelPromotion } = await import("@/server/platform-pricing");
    await expect(cancelPromotion({ id: "promo_x", reason: "ab", actorId: "u1" })).resolves.toEqual({
      ok: false,
      reason: "reason_required"
    });
    expect(getDb).not.toHaveBeenCalled();
  });
});
