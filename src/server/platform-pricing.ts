import { randomUUID } from "node:crypto";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { auditEvents, platformPrices, users } from "@/db/schema";
import {
  PRICE_KEYS,
  PRICE_MAX_BAHT,
  PRICE_MIN_BAHT,
  validatePriceBook,
  type PriceBook,
  type PriceBookRefusal,
  type PriceKey,
  type PricePromotion
} from "@/lib/pricing";

/**
 * ประตูเดียวของราคา (IP-085, ADR 0027) — แบบเดียวกับทะเบียนแอปและช่องทางติดต่อ: ตัวเลขที่ขึ้นหน้า
 * `/pricing` คือแถวที่ผู้ดูแลตั้ง ไม่ใช่ค่าใน source · ทุกการแก้มีคนทำ เวลา และเหตุผลติดในบันทึก
 * การเปลี่ยนแปลง
 *
 * **อ่านไม่ได้ = ไม่แสดงตัวเลข** ไม่ถอยไปใช้ `seededPriceBook` — ราคาที่ผู้ดูแลเปลี่ยนไปแล้วจะกลับมา
 * ทุกครั้งที่ฐานสะดุด ซึ่งเป็นคำแถลงผิด แบบเดียวกับที่ ADR 0014 ปฏิเสธสำหรับทะเบียนแอป
 */

const REASON_MIN_LENGTH = 4;
const RECENT_CHANGES = 10;

/** ประเภทเหตุการณ์ของราคา ลงทะเบียนไว้ที่ `src/server/admin/audit-log.ts` kind `pricing` */
const PRICE_EVENT_TYPES = ["price.set_by_administrator", "price.seeded_by_migration"];

function isPriceKey(value: string): value is PriceKey {
  return (PRICE_KEYS as readonly string[]).includes(value);
}

function isValidAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= PRICE_MIN_BAHT && value <= PRICE_MAX_BAHT;
}

/** สามแถวครบและทุกค่าอยู่ในช่วง ไม่งั้น null — ตารางที่ขาดแถวคือตารางที่ตอบไม่ได้ ไม่ใช่ราคาศูนย์ */
function toPriceBook(rows: readonly { key: string; amountBaht: number }[]): PriceBook | null {
  const byKey = new Map(rows.map((row) => [row.key, row.amountBaht]));
  const book = {} as PriceBook;
  for (const key of PRICE_KEYS) {
    const amount = byKey.get(key);
    if (!isValidAmount(amount)) return null;
    book[key] = amount;
  }
  return book;
}

export type PriceBookResult = { ok: true; book: PriceBook; promotions: PricePromotion[] } | { ok: false; reason: "unavailable" };

/** fail closed: ฐานอ่านไม่ได้ · key ไม่ครบสามตัว · ค่าไม่ใช่จำนวนเต็มในช่วง → unavailable ไม่ถอยไปใช้ seededPriceBook */
export async function readPriceBook(now: Date = new Date()): Promise<PriceBookResult> {
  void now;
  try {
    const db = getDb();
    const rows = await db.select({ key: platformPrices.key, amountBaht: platformPrices.amountBaht }).from(platformPrices);
    const book = toPriceBook(rows);
    if (!book) return { ok: false, reason: "unavailable" };
    return { ok: true, book, promotions: [] };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export type AdminPrice = { key: PriceKey; amountBaht: number; updatedAt: Date; updatedByEmail: string | null };
export type PriceChange = {
  id: string;
  key: string;
  before: number | null;
  after: number | null;
  reason: string;
  createdAt: Date;
  actorEmail: string | null;
};
export type AdminPricingResult = { ok: true; prices: AdminPrice[]; recent: PriceChange[] } | { ok: false; reason: "unavailable" };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readAmount(side: unknown): number | null {
  if (!isPlainObject(side)) return null;
  return typeof side.amountBaht === "number" ? side.amountBaht : null;
}

export async function readPricingForAdmin(): Promise<AdminPricingResult> {
  try {
    const db = getDb();
    const rows = await db
      .select({
        key: platformPrices.key,
        amountBaht: platformPrices.amountBaht,
        updatedAt: platformPrices.updatedAt,
        updatedByEmail: users.email
      })
      .from(platformPrices)
      .leftJoin(users, eq(users.id, platformPrices.updatedBy))
      .orderBy(asc(platformPrices.key));

    if (!toPriceBook(rows)) return { ok: false, reason: "unavailable" };
    const byKey = new Map(rows.map((row) => [row.key, row]));
    const prices = PRICE_KEYS.map((key): AdminPrice => {
      const row = byKey.get(key)!;
      return { key, amountBaht: row.amountBaht, updatedAt: row.updatedAt, updatedByEmail: row.updatedByEmail ?? null };
    });

    const events = await db
      .select({
        id: auditEvents.id,
        resourceId: auditEvents.resourceId,
        metadata: auditEvents.metadata,
        createdAt: auditEvents.createdAt,
        actorEmail: users.email
      })
      .from(auditEvents)
      .leftJoin(users, eq(users.id, auditEvents.actorId))
      .where(inArray(auditEvents.eventType, PRICE_EVENT_TYPES))
      .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
      .limit(RECENT_CHANGES);

    const recent = events.map((event): PriceChange => {
      const metadata = isPlainObject(event.metadata) ? event.metadata : {};
      return {
        id: event.id,
        key: event.resourceId,
        before: readAmount(metadata.before),
        after: readAmount(metadata.after),
        reason: typeof metadata.reason === "string" ? metadata.reason : "",
        createdAt: event.createdAt,
        actorEmail: event.actorEmail ?? null
      };
    });

    return { ok: true, prices, recent };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export type SetPriceResult =
  | { ok: true }
  | {
      ok: false;
      reason: "reason_required" | "unknown_price" | "unchanged" | "price_book_incomplete" | PriceBookRefusal | "promotion_not_below_price";
    };

/**
 * ขั้น: เหตุผล → key → (transaction) ล็อกทั้งสามแถว → ครบไหม → เท่าเดิมไหม → กติกา ADR 0011 กับ book ใหม่
 * → เขียนแถว + บันทึก ในก้อนเดียว
 *
 * ล็อกทั้งสามแถว ไม่ใช่แถวเดียว เพราะกติกาเป็นความสัมพันธ์ระหว่างราคา: สองการแก้ที่ผ่านเดี่ยว ๆ
 * อาจรวมกันผิดกติกาได้ ถ้าแต่ละอันตรวจกับค่าเก่าของอีกอัน
 */
export async function setPrice(input: { key: string; amountBaht: number; reason: string; actorId: string }): Promise<SetPriceResult> {
  const reason = input.reason.trim();
  if (reason.length < REASON_MIN_LENGTH) return { ok: false, reason: "reason_required" };
  if (!isPriceKey(input.key)) return { ok: false, reason: "unknown_price" };
  const key = input.key;
  const amountBaht = input.amountBaht;

  const db = getDb();
  return await db.transaction(async (tx): Promise<SetPriceResult> => {
    const rows = await tx
      .select({ key: platformPrices.key, amountBaht: platformPrices.amountBaht })
      .from(platformPrices)
      .orderBy(asc(platformPrices.key))
      .for("update");

    const current = toPriceBook(rows);
    if (!current) return { ok: false, reason: "price_book_incomplete" };
    if (current[key] === amountBaht) return { ok: false, reason: "unchanged" };

    const next: PriceBook = { ...current, [key]: amountBaht };
    const valid = validatePriceBook(next);
    if (!valid.ok) return { ok: false, reason: valid.reason };

    await tx
      .update(platformPrices)
      .set({ amountBaht, updatedBy: input.actorId, updatedAt: new Date() })
      .where(eq(platformPrices.key, key));

    await tx.insert(auditEvents).values({
      id: randomUUID(),
      // ระดับแพลตฟอร์ม: ราคาเป็นของแพลตฟอร์ม ไม่ใช่ของลูกค้ารายใด
      organizationId: null,
      actorId: input.actorId,
      eventType: "price.set_by_administrator",
      resourceType: "platform_price",
      resourceId: key,
      metadata: { reason, before: { amountBaht: current[key] }, after: { amountBaht } }
    });

    return { ok: true };
  });
}
