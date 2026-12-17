import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { headers } from "next/headers";
import { getDb } from "@/db";
import { auditEvents, platformAdministrators, users } from "@/db/schema";
import { getPlatformSessionUser } from "@/server/auth-session";

/**
 * ADR 0012. The only place a back-office surface may ask whether someone is allowed in.
 *
 * It fails closed at every step. No session, no unrevoked row, or a database that cannot be read
 * all produce a refusal — never an allowance. That last case is the one systems usually get wrong:
 * a lookup that throws is not evidence of permission, and treating it as "let them through for
 * now" turns an outage into an open door.
 *
 * The scope this grants is platform content and aggregate counts. It carries no right to read an
 * organization's projects, drawings, take-off lines or price sets; those stay behind
 * `projects.organization_id`. Widening that is a different decision and a different ADR.
 */

export type PlatformAdmin = {
  userId: string;
  email: string;
  name: string;
  grantedAt: Date;
};

export type PlatformAdminRefusal = "unauthenticated" | "not_an_administrator" | "unavailable";

export type PlatformAdminResult = { ok: true; admin: PlatformAdmin } | { ok: false; reason: PlatformAdminRefusal };

/** Reads the current session and decides. Every admin route starts here. */
export async function resolvePlatformAdmin(): Promise<PlatformAdminResult> {
  const user = await getPlatformSessionUser(await headers());
  if (!user) return { ok: false, reason: "unauthenticated" };

  try {
    const admin = await findActiveAdministrator(user.id);
    if (!admin) return { ok: false, reason: "not_an_administrator" };
    return { ok: true, admin: { userId: user.id, email: user.email, name: user.name, grantedAt: admin.grantedAt } };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

async function findActiveAdministrator(userId: string) {
  const db = getDb();
  const [row] = await db
    .select({ id: platformAdministrators.id, grantedAt: platformAdministrators.grantedAt })
    .from(platformAdministrators)
    .where(and(eq(platformAdministrators.userId, userId), isNull(platformAdministrators.revokedAt)))
    .limit(1);
  return row ?? null;
}

/** True only for an unrevoked grant. Used by the bootstrap script to refuse a second break-glass. */
export async function countActiveAdministrators(): Promise<number> {
  const db = getDb();
  const rows = await db
    .select({ id: platformAdministrators.id })
    .from(platformAdministrators)
    .where(isNull(platformAdministrators.revokedAt));
  return rows.length;
}

/**
 * อีเมลที่ใช้ค้นสมาชิกตอนมอบสิทธิ์ · ตัดช่องว่างและทำเป็นตัวพิมพ์เล็ก ให้ตรงกับสคริปต์ break-glass
 * ที่ค้นด้วย `lower(email)` · ต้องมี "@" และยาวไม่เกิน 254 ตัวอักษร ไม่งั้นคืน null
 */
export function normalizeGrantEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (!email.includes("@") || email.length > 254) return null;
  return email;
}

const NOTE_MIN_LENGTH = 4;

/**
 * ทุกการเขียนตารางนี้ล็อกด้วยโหมดเดียวกับสคริปต์ break-glass เป็นคำสั่งแรกของ transaction
 * โหมดนี้ชนกับตัวเอง สองการมอบหรือสองการถอนจึงเดินทีละคน แต่ไม่กันการอ่าน `resolvePlatformAdmin`
 * จึงไม่มีหน้าใดค้างระหว่างรอ · รายชื่อที่ยังไม่ถอนต้องอ่าน *หลัง* ล็อก ไม่งั้นการตัดสินใช้ข้อมูลเก่า
 */
type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

async function lockAndReadActiveUserIds(tx: Transaction): Promise<string[]> {
  await tx.execute(sql`LOCK TABLE platform_administrators IN SHARE ROW EXCLUSIVE MODE`);
  const rows = await tx
    .select({ userId: platformAdministrators.userId })
    .from(platformAdministrators)
    .where(isNull(platformAdministrators.revokedAt));
  return rows.map((row) => row.userId);
}

export type GrantResult =
  | { ok: true; administratorId: string; userId: string; name: string; email: string }
  | {
      ok: false;
      reason:
        | "invalid_email"
        | "reason_required"
        | "actor_not_an_administrator"
        | "unknown_user"
        | "ambiguous_email"
        | "already_an_administrator";
    };

/**
 * `grantedBy` is null only for the break-glass grant, which by definition has no administrator to
 * attribute it to. Every other grant names one, and both paths write an audit event with the
 * granting actor rather than the receiving one — the interesting fact is who decided.
 *
 * การตรวจทั้งหมดเกิดใน transaction เดียวกับการเขียน หลังล็อกตาราง — ก่อนหน้านี้ตรวจแล้วค่อยเขียน
 * นอก transaction การกดมอบซ้อนกันสองครั้งจึงได้สองแถว และการถอนที่ถอนแค่แถวแรกทิ้งให้คนนั้น
 * ยังเป็นผู้ดูแลอยู่ (IP-245)
 */
export async function grantPlatformAdministrator(input: {
  email: string;
  grantedBy: string | null;
  note?: string;
}): Promise<GrantResult> {
  const email = normalizeGrantEmail(input.email);
  if (!email) return { ok: false, reason: "invalid_email" };

  const note = input.note?.trim() ?? "";
  if (input.grantedBy !== null && note.length < NOTE_MIN_LENGTH) return { ok: false, reason: "reason_required" };

  const db = getDb();
  return await db.transaction(async (tx): Promise<GrantResult> => {
    const activeUserIds = await lockAndReadActiveUserIds(tx);
    if (input.grantedBy !== null && !activeUserIds.includes(input.grantedBy)) {
      return { ok: false, reason: "actor_not_an_administrator" };
    }

    const targets = await tx
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`)
      .limit(2);
    if (targets.length === 0) return { ok: false, reason: "unknown_user" };
    if (targets.length > 1) return { ok: false, reason: "ambiguous_email" };
    const [target] = targets;
    if (activeUserIds.includes(target.id)) return { ok: false, reason: "already_an_administrator" };

    const administratorId = randomUUID();
    await tx.insert(platformAdministrators).values({
      id: administratorId,
      userId: target.id,
      grantedBy: input.grantedBy,
      note: note || null
    });
    await tx.insert(auditEvents).values({
      id: randomUUID(),
      actorId: input.grantedBy,
      eventType: input.grantedBy ? "platform_admin.granted" : "platform_admin.bootstrapped",
      resourceType: "platform_administrator",
      resourceId: administratorId,
      metadata: { email: target.email, note: note || null }
    });

    return { ok: true, administratorId, userId: target.id, name: target.name, email: target.email };
  });
}

export type RevocationRefusal =
  | "actor_not_an_administrator"
  | "not_an_administrator"
  | "last_administrator"
  | "cannot_revoke_self";

/**
 * ลำดับการตัดสินการถอน แยกเป็นฟังก์ชันล้วนให้เทสต์ถือได้ · `activeUserIds` ต้องอ่านภายในล็อก
 *
 * ผู้ทำไม่อยู่ในรายชื่อ → เป้าหมายไม่อยู่ → เหลือ ≤ 1 คน (นับคนไม่ซ้ำ) → ผู้ทำคือเป้าหมาย
 * ผลคือ คนเดียวถอนตัวเองได้ `last_administrator` · หลายคนแล้วถอนตัวเองได้ `cannot_revoke_self` ·
 * สองคนถอนกันพร้อมกัน คนที่ได้ล็อกทีหลังถูกปฏิเสธด้วย `actor_not_an_administrator` เหลือหนึ่งคนเสมอ
 */
export function decideRevocation(input: {
  activeUserIds: readonly string[];
  actorId: string;
  targetUserId: string;
}): { ok: true } | { ok: false; reason: RevocationRefusal } {
  const active = new Set(input.activeUserIds);
  if (!active.has(input.actorId)) return { ok: false, reason: "actor_not_an_administrator" };
  if (!active.has(input.targetUserId)) return { ok: false, reason: "not_an_administrator" };
  if (active.size <= 1) return { ok: false, reason: "last_administrator" };
  if (input.actorId === input.targetUserId) return { ok: false, reason: "cannot_revoke_self" };
  return { ok: true };
}

export type RevokeResult = { ok: true } | { ok: false; reason: "reason_required" | RevocationRefusal };

/**
 * ADR 0026 (แก้ ADR 0012): ถอนสิทธิ์ของตัวเองไม่ได้ และถอนผู้ดูแลคนสุดท้ายไม่ได้ · บัญชีใดก็ยังถอนได้
 * เสมอโดยมอบสิทธิ์ให้อีกคนก่อนแล้วให้คนนั้นถอน สิ่งเดียวที่ทำจากหน้าจอไม่ได้คือทำให้เหลือศูนย์คน
 * ซึ่งต้องทำที่ฐานข้อมูลโดยตรง · ทั้งสองข้อบังคับที่นี่ภายในล็อก ไม่ใช่ที่หน้าจอ
 *
 * ถอน *ทุกแถว* ที่ยังไม่ถอนของคนนั้น ไม่ใช่แถวแรก — แถวซ้ำที่เกิดก่อนมีล็อกจะไม่ทิ้งสิทธิ์ค้างไว้
 */
export async function revokePlatformAdministrator(input: {
  userId: string;
  revokedBy: string;
  note: string;
}): Promise<RevokeResult> {
  const note = input.note.trim();
  if (note.length < NOTE_MIN_LENGTH) return { ok: false, reason: "reason_required" };

  const db = getDb();
  return await db.transaction(async (tx): Promise<RevokeResult> => {
    const activeUserIds = await lockAndReadActiveUserIds(tx);
    const decision = decideRevocation({ activeUserIds, actorId: input.revokedBy, targetUserId: input.userId });
    if (!decision.ok) return decision;

    const now = new Date();
    const revoked = await tx
      .update(platformAdministrators)
      .set({ revokedAt: now, revokedBy: input.revokedBy, updatedAt: now })
      .where(and(eq(platformAdministrators.userId, input.userId), isNull(platformAdministrators.revokedAt)))
      .returning({ id: platformAdministrators.id });

    const [target] = await tx.select({ email: users.email }).from(users).where(eq(users.id, input.userId)).limit(1);

    await tx.insert(auditEvents).values({
      id: randomUUID(),
      actorId: input.revokedBy,
      eventType: "platform_admin.revoked",
      resourceType: "platform_administrator",
      resourceId: revoked[0]?.id ?? input.userId,
      metadata: { revokedUserId: input.userId, email: target?.email ?? null, note }
    });

    return { ok: true };
  });
}

export type AdministratorRecord = {
  id: string;
  userId: string;
  name: string;
  email: string;
  grantedAt: Date;
  /** null = มอบด้วยสคริปต์ break-glass */
  grantedByEmail: string | null;
  revokedAt: Date | null;
  revokedByEmail: string | null;
  note: string | null;
};

export type AdministratorsResult =
  | { ok: true; active: AdministratorRecord[]; history: AdministratorRecord[] }
  | { ok: false; reason: "unavailable" };

/** history = ทุกแถวรวมที่ถอนแล้ว เรียงวันที่ได้รับจากใหม่ไปเก่า · active = แถวที่ยังไม่ถอนในลำดับเดียวกัน */
export async function readAdministratorsForAdmin(): Promise<AdministratorsResult> {
  try {
    const db = getDb();
    const granter = alias(users, "granter");
    const revoker = alias(users, "revoker");
    const history = await db
      .select({
        id: platformAdministrators.id,
        userId: platformAdministrators.userId,
        name: users.name,
        email: users.email,
        grantedAt: platformAdministrators.grantedAt,
        grantedByEmail: granter.email,
        revokedAt: platformAdministrators.revokedAt,
        revokedByEmail: revoker.email,
        note: platformAdministrators.note
      })
      .from(platformAdministrators)
      .innerJoin(users, eq(users.id, platformAdministrators.userId))
      .leftJoin(granter, eq(granter.id, platformAdministrators.grantedBy))
      .leftJoin(revoker, eq(revoker.id, platformAdministrators.revokedBy))
      .orderBy(sql`${platformAdministrators.grantedAt} desc`, sql`${platformAdministrators.id} desc`);

    return { ok: true, active: history.filter((row) => row.revokedAt === null), history };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
