import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/db";
import { auditEvents, platformPricePromotions, platformPrices, users } from "@/db/schema";
import {
  PRICE_KEYS,
  PRICE_MAX_BAHT,
  PRICE_MIN_BAHT,
  PROMOTABLE_TARGETS,
  PROMOTION_LABEL_MAX,
  promotionStatus,
  promotionWindow,
  validatePriceBook,
  type PriceBook,
  type PriceBookRefusal,
  type PriceKey,
  type PricePromotion,
  type PromotionStatus,
  type PromotionTarget,
  type PromotionWindowRefusal
} from "@/lib/pricing";
import { todayIsoBangkok } from "@/lib/thai-date";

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

/**
 * fail closed: ฐานอ่านไม่ได้ · key ไม่ครบสามตัว · ค่าไม่ใช่จำนวนเต็มในช่วง → unavailable ไม่ถอยไปใช้ seededPriceBook
 * อ่านช่วงลดราคาใน `try` เดียวกัน — อ่านโปรไม่ได้ก็ unavailable ทั้งก้อน ไม่แสดงราคาปกติแทนราคาที่ลดอยู่
 */
export async function readPriceBook(now: Date = new Date()): Promise<PriceBookResult> {
  try {
    const db = getDb();
    const rows = await db.select({ key: platformPrices.key, amountBaht: platformPrices.amountBaht }).from(platformPrices);
    const book = toPriceBook(rows);
    if (!book) return { ok: false, reason: "unavailable" };

    const promotionRows = await db
      .select({
        id: platformPricePromotions.id,
        label: platformPricePromotions.label,
        target: platformPricePromotions.target,
        promoPriceBaht: platformPricePromotions.promoPriceBaht,
        startsAt: platformPricePromotions.startsAt,
        endsAt: platformPricePromotions.endsAt
      })
      .from(platformPricePromotions)
      .where(
        and(
          isNull(platformPricePromotions.cancelledAt),
          gt(platformPricePromotions.endsAt, now),
          inArray(platformPricePromotions.target, [...PROMOTABLE_TARGETS])
        )
      )
      .orderBy(asc(platformPricePromotions.startsAt));

    const promotions = promotionRows.map(
      (row): PricePromotion => ({
        id: row.id,
        label: row.label,
        target: row.target as PromotionTarget,
        promoPriceBaht: row.promoPriceBaht,
        startsAtIso: row.startsAt.toISOString(),
        endsAtIso: row.endsAt.toISOString()
      })
    );
    return { ok: true, book, promotions };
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

    // ราคาช่วงลดต้องต่ำกว่าราคาปกติเสมอ (ADR 0027 ข้อ 7) — การตั้งโปรล็อกแถวราคาเดียวกันนี้ จึงแข่งกันไม่ได้
    const [blocking] = await tx
      .select({ id: platformPricePromotions.id })
      .from(platformPricePromotions)
      .where(
        and(
          eq(platformPricePromotions.target, key),
          isNull(platformPricePromotions.cancelledAt),
          gt(platformPricePromotions.endsAt, new Date()),
          gte(platformPricePromotions.promoPriceBaht, amountBaht)
        )
      )
      .limit(1);
    if (blocking) return { ok: false, reason: "promotion_not_below_price" };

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

/* -------------------------------------------------------------------------------------------- */
/* ช่วงลดราคา                                                                                    */
/* -------------------------------------------------------------------------------------------- */

const PAST_PROMOTIONS = 20;

export type AdminPromotion = {
  id: string;
  target: PromotionTarget;
  label: string;
  promoPriceBaht: number;
  standardPriceBaht: number | null;
  startsAt: Date;
  endsAt: Date;
  /** วันสุดท้ายที่ยังลด ตามเวลาไทย (สำหรับแสดง) — `endsAt` คือเที่ยงคืนต้นวันถัดไป */
  lastDayIso: string;
  status: PromotionStatus;
  createdByEmail: string | null;
  cancelledAt: Date | null;
  cancelledByEmail: string | null;
};

export type AdminPromotionsResult = { ok: true; current: AdminPromotion[]; past: AdminPromotion[] } | { ok: false; reason: "unavailable" };

/** current = กำลังใช้ + ยังไม่เริ่ม เรียงวันเริ่ม · past = จบแล้ว + ถูกยกเลิก 20 แถวล่าสุด (เรียงตามเวลาที่จบหรือถูกยกเลิก) */
export async function readPromotionsForAdmin(now: Date = new Date()): Promise<AdminPromotionsResult> {
  try {
    const db = getDb();
    const creator = alias(users, "promotion_creator");
    const canceller = alias(users, "promotion_canceller");

    const prices = await db.select({ key: platformPrices.key, amountBaht: platformPrices.amountBaht }).from(platformPrices);
    const standard = new Map(prices.map((row) => [row.key, row.amountBaht]));

    const select = () =>
      db
        .select({
          id: platformPricePromotions.id,
          target: platformPricePromotions.target,
          label: platformPricePromotions.label,
          promoPriceBaht: platformPricePromotions.promoPriceBaht,
          startsAt: platformPricePromotions.startsAt,
          endsAt: platformPricePromotions.endsAt,
          cancelledAt: platformPricePromotions.cancelledAt,
          createdByEmail: creator.email,
          cancelledByEmail: canceller.email
        })
        .from(platformPricePromotions)
        .leftJoin(creator, eq(creator.id, platformPricePromotions.createdBy))
        .leftJoin(canceller, eq(canceller.id, platformPricePromotions.cancelledBy));

    const currentRows = await select()
      .where(and(isNull(platformPricePromotions.cancelledAt), gt(platformPricePromotions.endsAt, now)))
      .orderBy(asc(platformPricePromotions.startsAt));
    const pastRows = await select()
      .where(or(sql`${platformPricePromotions.cancelledAt} IS NOT NULL`, lte(platformPricePromotions.endsAt, now)))
      .orderBy(
        desc(sql`coalesce(${platformPricePromotions.cancelledAt}, ${platformPricePromotions.endsAt})`),
        desc(platformPricePromotions.id)
      )
      .limit(PAST_PROMOTIONS);

    const toAdmin = (row: (typeof currentRows)[number]): AdminPromotion => ({
      id: row.id,
      target: row.target as PromotionTarget,
      label: row.label,
      promoPriceBaht: row.promoPriceBaht,
      standardPriceBaht: standard.get(row.target) ?? null,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      lastDayIso: todayIsoBangkok(new Date(row.endsAt.getTime() - 1)),
      status: promotionStatus(
        {
          startsAtIso: row.startsAt.toISOString(),
          endsAtIso: row.endsAt.toISOString(),
          cancelledAtIso: row.cancelledAt ? row.cancelledAt.toISOString() : null
        },
        now
      ),
      createdByEmail: row.createdByEmail ?? null,
      cancelledAt: row.cancelledAt,
      cancelledByEmail: row.cancelledByEmail ?? null
    });

    return { ok: true, current: currentRows.map(toAdmin), past: pastRows.map(toAdmin) };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export type CreatePromotionResult =
  | { ok: true; id: string }
  | {
      ok: false;
      reason:
        | "reason_required"
        | "invalid_target"
        | "target_not_supported"
        | "invalid_label"
        | "invalid_amount"
        | PromotionWindowRefusal
        | "not_below_price"
        | "overlaps";
    };

/** รหัสข้อผิดพลาดของ Postgres — drizzle ห่อข้อผิดพลาดของ pg ไว้ใน `cause` */
function postgresCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const outer = error as { code?: unknown; cause?: { code?: unknown } };
  const code = outer.cause?.code ?? outer.code;
  return typeof code === "string" ? code : undefined;
}

const EXCLUSION_VIOLATION = "23P01";

/**
 * ตรวจข้อมูลทั้งหมดก่อนแตะฐาน → transaction: ล็อกแถวราคาของรายการนั้น (ล็อกเดียวกับ `setPrice` จึงแข่งกัน
 * ไม่ได้) → ต่ำกว่าราคาปกติไหม → ซ้อนไหม → เขียนแถว + บันทึก · exclusion constraint ที่ฐานเป็นด่านสุดท้าย
 * ถ้ามีอะไรทะลุมาถึง (`23P01`) ตอบ `overlaps` ไม่ใช่ข้อผิดพลาด 500
 */
export async function createPromotion(input: {
  target: string;
  label: string;
  promoPriceBaht: number;
  startsOn: string;
  endsOn: string;
  reason: string;
  actorId: string;
  now?: Date;
}): Promise<CreatePromotionResult> {
  const now = input.now ?? new Date();
  const reason = input.reason.trim();
  if (reason.length < REASON_MIN_LENGTH) return { ok: false, reason: "reason_required" };
  if (!isPriceKey(input.target)) return { ok: false, reason: "invalid_target" };
  const target = input.target;
  if (!PROMOTABLE_TARGETS.includes(target)) return { ok: false, reason: "target_not_supported" };
  const label = input.label.trim();
  if (label.length < 1 || label.length > PROMOTION_LABEL_MAX) return { ok: false, reason: "invalid_label" };
  if (!isValidAmount(input.promoPriceBaht)) return { ok: false, reason: "invalid_amount" };
  const promoPriceBaht = input.promoPriceBaht;
  const window = promotionWindow(input.startsOn, input.endsOn, now);
  if (!window.ok) return { ok: false, reason: window.reason };
  const { startsAt, endsAt } = window;

  const db = getDb();
  try {
    return await db.transaction(async (tx): Promise<CreatePromotionResult> => {
      const [price] = await tx
        .select({ amountBaht: platformPrices.amountBaht })
        .from(platformPrices)
        .where(eq(platformPrices.key, target))
        .for("update");
      if (!price) throw new Error(`platform_prices has no row for ${target}`);
      if (!(promoPriceBaht < price.amountBaht)) return { ok: false, reason: "not_below_price" };

      const [overlapping] = await tx
        .select({ id: platformPricePromotions.id })
        .from(platformPricePromotions)
        .where(
          and(
            eq(platformPricePromotions.target, target),
            isNull(platformPricePromotions.cancelledAt),
            lt(platformPricePromotions.startsAt, endsAt),
            gt(platformPricePromotions.endsAt, startsAt)
          )
        )
        .limit(1);
      if (overlapping) return { ok: false, reason: "overlaps" };

      const id = `promo_${randomUUID()}`;
      await tx.insert(platformPricePromotions).values({
        id,
        target,
        label,
        promoPriceBaht,
        startsAt,
        endsAt,
        createdBy: input.actorId
      });

      await tx.insert(auditEvents).values({
        id: randomUUID(),
        organizationId: null,
        actorId: input.actorId,
        eventType: "price_promotion.created_by_administrator",
        resourceType: "price_promotion",
        resourceId: id,
        metadata: {
          reason,
          before: null,
          after: { target, label, promoPriceBaht, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() },
          standardPriceBaht: price.amountBaht
        }
      });

      return { ok: true, id };
    });
  } catch (error) {
    if (postgresCode(error) === EXCLUSION_VIOLATION) return { ok: false, reason: "overlaps" };
    throw error;
  }
}

export type CancelPromotionResult =
  | { ok: true }
  | { ok: false; reason: "reason_required" | "unknown_promotion" | "already_cancelled" | "already_ended" };

/**
 * ยกเลิกด้วยการประทับเวลา ไม่ลบแถว · ไม่มีการแก้ช่วงลดราคา: จะเปลี่ยนต้องยกเลิกแล้วตั้งใหม่
 * ทุกการเปลี่ยนจึงมีสองแถวในบันทึก
 */
export async function cancelPromotion(input: { id: string; reason: string; actorId: string; now?: Date }): Promise<CancelPromotionResult> {
  const now = input.now ?? new Date();
  const reason = input.reason.trim();
  if (reason.length < REASON_MIN_LENGTH) return { ok: false, reason: "reason_required" };

  const db = getDb();
  return await db.transaction(async (tx): Promise<CancelPromotionResult> => {
    const [row] = await tx
      .select({
        target: platformPricePromotions.target,
        label: platformPricePromotions.label,
        promoPriceBaht: platformPricePromotions.promoPriceBaht,
        startsAt: platformPricePromotions.startsAt,
        endsAt: platformPricePromotions.endsAt,
        cancelledAt: platformPricePromotions.cancelledAt
      })
      .from(platformPricePromotions)
      .where(eq(platformPricePromotions.id, input.id))
      .for("update");
    if (!row) return { ok: false, reason: "unknown_promotion" };
    if (row.cancelledAt) return { ok: false, reason: "already_cancelled" };
    if (row.endsAt.getTime() <= now.getTime()) return { ok: false, reason: "already_ended" };

    await tx
      .update(platformPricePromotions)
      .set({ cancelledAt: now, cancelledBy: input.actorId, updatedAt: now })
      .where(eq(platformPricePromotions.id, input.id));

    await tx.insert(auditEvents).values({
      id: randomUUID(),
      organizationId: null,
      actorId: input.actorId,
      eventType: "price_promotion.cancelled_by_administrator",
      resourceType: "price_promotion",
      resourceId: input.id,
      metadata: {
        reason,
        before: {
          target: row.target,
          label: row.label,
          promoPriceBaht: row.promoPriceBaht,
          startsAt: row.startsAt.toISOString(),
          endsAt: row.endsAt.toISOString(),
          cancelledAt: null
        },
        after: { cancelledAt: now.toISOString() }
      }
    });

    return { ok: true };
  });
}
