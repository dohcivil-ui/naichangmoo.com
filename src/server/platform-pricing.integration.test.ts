import { randomUUID } from "node:crypto";
import { and, count, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRICE_KEYS, seededPriceBook, validatePriceBook, type PriceBook } from "@/lib/pricing";

/**
 * IP-085 / ADR 0027. ราคาของแพลตฟอร์มกับฐานข้อมูลจริง
 *
 * เปิดด้วยธงเสมอ และ **ไม่อ่าน `.env`** — repo นี้อยู่บนเครื่องจริง `.env` ของเครื่องจึงชี้ฐานจริง ·
 * ต้องตั้ง DATABASE_URL เองทุกครั้ง และด่านข้างล่างปฏิเสธฐานที่ไม่ใช่ฐานทดสอบในเครื่อง
 *   ADMIN_DB_TESTS=1 DATABASE_URL=postgresql://...@127.0.0.1:.../fresh pnpm vitest run <ไฟล์นี้>
 *
 * ไฟล์นี้แก้ราคาสามแถวจริงของฐานทดสอบ แล้วคืนเป็นค่าตั้งต้นใน `afterAll` · ผู้ใช้ทดสอบขึ้นต้นด้วย
 * test_price_ และบันทึกของผู้ใช้นั้นถูกลบทิ้งท้ายเทสต์
 */
const enabled = process.env.ADMIN_DB_TESTS === "1";

const ALLOWED_TEST_HOSTS = ["127.0.0.1", "localhost", "ncm-admin-copy"];

function assertTestDatabase() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("ADMIN_DB_TESTS=1 ต้องตั้ง DATABASE_URL เอง ไฟล์นี้ไม่อ่าน .env");
  let host: string;
  try {
    host = new URL(connectionString).hostname;
  } catch {
    throw new Error("DATABASE_URL อ่านไม่ออก");
  }
  if (!ALLOWED_TEST_HOSTS.includes(host)) {
    throw new Error(`ปฏิเสธฐาน ${host}: integration test ของหลังบ้านรันได้เฉพาะฐานทดสอบในเครื่อง`);
  }
}

if (enabled) assertTestDatabase();

const RUN = `test_price_${randomUUID()}`;
const ACTOR = { id: `${RUN}_actor`, email: `${RUN}_actor@example.invalid`, name: "ผู้ทดสอบราคา" };

/** รหัสข้อผิดพลาดของ Postgres — drizzle ห่อข้อผิดพลาดของ pg ไว้ใน `cause` */
function pgCode(error: unknown): string | undefined {
  const outer = error as { code?: string; cause?: { code?: string } };
  return outer?.cause?.code ?? outer?.code;
}

describe.skipIf(!enabled)("ราคาของแพลตฟอร์ม แตะฐานข้อมูลจริง", () => {
  let db: ReturnType<typeof import("@/db").getDb>;
  let schema: typeof import("@/db/schema");
  let mod: typeof import("@/server/platform-pricing");

  async function readBook(): Promise<PriceBook> {
    const rows = await db.select({ key: schema.platformPrices.key, amount: schema.platformPrices.amountBaht }).from(schema.platformPrices);
    return Object.fromEntries(rows.map((row) => [row.key, row.amount])) as PriceBook;
  }

  async function auditCountOfActor() {
    const [row] = await db.select({ total: count() }).from(schema.auditEvents).where(eq(schema.auditEvents.actorId, ACTOR.id));
    return row.total;
  }

  /** ตั้งราคาตรงที่ฐาน ข้ามกติกา — ใช้จัดฉากก่อนเทสต์เท่านั้น */
  async function forceBook(book: PriceBook) {
    for (const key of PRICE_KEYS) {
      await db.update(schema.platformPrices).set({ amountBaht: book[key] }).where(eq(schema.platformPrices.key, key));
    }
  }

  async function cleanup() {
    await db.delete(schema.auditEvents).where(eq(schema.auditEvents.actorId, ACTOR.id));
    for (const key of PRICE_KEYS) {
      await db
        .update(schema.platformPrices)
        .set({ amountBaht: seededPriceBook[key], updatedBy: null })
        .where(eq(schema.platformPrices.key, key));
    }
    await db.delete(schema.users).where(eq(schema.users.id, ACTOR.id));
  }

  beforeAll(async () => {
    db = (await import("@/db")).getDb();
    schema = await import("@/db/schema");
    mod = await import("@/server/platform-pricing");
    await db.insert(schema.users).values(ACTOR);
  });

  afterAll(async () => {
    if (db) await cleanup();
  });

  it("starts from the three seeded rows and the seed's audit row", async () => {
    expect(await readBook()).toEqual(seededPriceBook);
    const [seed] = await db
      .select({ eventType: schema.auditEvents.eventType, actorId: schema.auditEvents.actorId, metadata: schema.auditEvents.metadata })
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.id, "audit_seed_0019_platform_prices"));
    expect(seed).toMatchObject({ eventType: "price.seeded_by_migration", actorId: null });
    expect((seed.metadata as { after: unknown }).after).toEqual(seededPriceBook);
    await expect(mod.readPriceBook()).resolves.toEqual({ ok: true, book: seededPriceBook, promotions: [] });
  });

  it("sets a price, records who and why, and the public read follows", async () => {
    const result = await mod.setPrice({ key: "vip_monthly", amountBaht: 1200, reason: "ทดสอบปรับราคา", actorId: ACTOR.id });
    expect(result).toEqual({ ok: true });

    const [row] = await db
      .select({ amount: schema.platformPrices.amountBaht, updatedBy: schema.platformPrices.updatedBy })
      .from(schema.platformPrices)
      .where(eq(schema.platformPrices.key, "vip_monthly"));
    expect(row).toEqual({ amount: 1200, updatedBy: ACTOR.id });

    const events = await db
      .select({ eventType: schema.auditEvents.eventType, organizationId: schema.auditEvents.organizationId, metadata: schema.auditEvents.metadata })
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.actorId, ACTOR.id), eq(schema.auditEvents.resourceId, "vip_monthly")));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventType: "price.set_by_administrator",
      organizationId: null,
      metadata: { reason: "ทดสอบปรับราคา", before: { amountBaht: 1170 }, after: { amountBaht: 1200 } }
    });

    const read = await mod.readPriceBook();
    expect(read.ok && read.book.vip_monthly).toBe(1200);

    const admin = await mod.readPricingForAdmin();
    expect(admin.ok).toBe(true);
    if (!admin.ok) return;
    expect(admin.prices.find((price) => price.key === "vip_monthly")).toMatchObject({ amountBaht: 1200, updatedByEmail: ACTOR.email });
    expect(admin.recent[0]).toMatchObject({ key: "vip_monthly", before: 1170, after: 1200, actorEmail: ACTOR.email });
  });

  it("writes nothing when the price is unchanged", async () => {
    const before = await auditCountOfActor();
    const current = (await readBook()).vip_monthly;
    await expect(mod.setPrice({ key: "vip_monthly", amountBaht: current, reason: "ไม่ได้เปลี่ยน", actorId: ACTOR.id })).resolves.toEqual({
      ok: false,
      reason: "unchanged"
    });
    expect(await auditCountOfActor()).toBe(before);
  });

  it("refuses a price that breaks the ADR 0011 ordering and changes nothing", async () => {
    const bookBefore = await readBook();
    const auditBefore = await auditCountOfActor();
    await expect(mod.setPrice({ key: "day_pass", amountBaht: 39, reason: "ลองลดบัตรรายวัน", actorId: ACTOR.id })).resolves.toEqual({
      ok: false,
      reason: "day_pass_not_dearest_per_day"
    });
    expect(await readBook()).toEqual(bookBefore);
    expect(await auditCountOfActor()).toBe(auditBefore);
  });

  it("lets at most one of two edits through when each passes alone but together they break the rule", async () => {
    await forceBook({ vip_monthly: 1170, vip_yearly: 10440, day_pass: 60 });
    // เดี่ยว ๆ: 60 > 1500/30 = 50 ผ่าน · 45 > 1170/30 = 39 ผ่าน · รวมกัน: 45 > 50 ไม่ผ่าน
    const results = await Promise.all([
      mod.setPrice({ key: "vip_monthly", amountBaht: 1500, reason: "ทดสอบพร้อมกัน", actorId: ACTOR.id }),
      mod.setPrice({ key: "day_pass", amountBaht: 45, reason: "ทดสอบพร้อมกัน", actorId: ACTOR.id })
    ]);
    expect(results.filter((result) => result.ok).length).toBeLessThanOrEqual(1);
    expect(validatePriceBook(await readBook())).toEqual({ ok: true });
  });

  it("refuses a row the application would never write, at the database", async () => {
    const outside = await db
      .execute(sql`INSERT INTO platform_prices (id, key, amount_baht) VALUES (${`${RUN}_x`}, 'lifetime', 100)`)
      .then(() => null, (error: unknown) => pgCode(error));
    expect(outside).toBe("23514");

    const zero = await db
      .execute(sql`INSERT INTO platform_prices (id, key, amount_baht) VALUES (${`${RUN}_zero`}, 'day_pass', 0)`)
      .then(() => null, (error: unknown) => pgCode(error));
    expect(zero).toBe("23514");

    const duplicate = await db
      .execute(sql`INSERT INTO platform_prices (id, key, amount_baht) VALUES (${`${RUN}_dup`}, 'day_pass', 49)`)
      .then(() => null, (error: unknown) => pgCode(error));
    expect(duplicate).toBe("23505");
  });
});
