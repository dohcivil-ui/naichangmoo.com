import { randomUUID } from "node:crypto";
import { and, count, eq, inArray, isNull, like, or } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * IP-245 / ADR 0026. การมอบและถอนผู้ดูแลกับฐานข้อมูลจริง — ข้อที่มีไฟล์นี้ไว้คือการทำพร้อมกัน
 * ซึ่ง unit test ถือไม่ได้: การมอบซ้อนสองครั้งต้องได้แถวเดียว และสองคนถอนกันเองพร้อมกันต้องเหลือหนึ่งคน
 *
 * เปิดด้วยธงเสมอ และ **ไม่อ่าน `.env`** — repo นี้อยู่บนเครื่องจริง `.env` ของเครื่องจึงชี้ฐานจริง
 * ต้องตั้ง DATABASE_URL เองทุกครั้ง และด่านข้างล่างปฏิเสธฐานที่ไม่ใช่ฐานทดสอบในเครื่อง
 *   ADMIN_DB_TESTS=1 DATABASE_URL=postgresql://...@127.0.0.1:.../fresh pnpm vitest run <ไฟล์นี้>
 *
 * ผู้ใช้ทุกคนที่ไฟล์นี้สร้างมี id ขึ้นต้นด้วย test_<uuid> ของรอบนั้น แล้วถูกลบพร้อมแถวสิทธิ์และ audit ท้ายเทสต์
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

// โมดูลนี้อ่าน session ผ่าน next/headers ซึ่งไม่มีนอก Next — เทสต์นี้ไม่เรียก resolvePlatformAdmin
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/server/auth-session", () => ({ getPlatformSessionUser: async () => null }));

const RUN = `test_${randomUUID()}`;
const person = (key: string) => ({ id: `${RUN}_${key}`, email: `${RUN}_${key}@example.invalid`, name: `ผู้ทดสอบ ${key}` });
const A = person("a");
const B = person("b");
const C = person("c");
const D = person("d");
const E = person("e");

describe.skipIf(!enabled)("มอบและถอนผู้ดูแลแพลตฟอร์ม แตะฐานข้อมูลจริง", () => {
  let db: ReturnType<typeof import("@/db").getDb>;
  let schema: typeof import("@/db/schema");
  let mod: typeof import("@/server/platform-admin");

  async function cleanup() {
    // เฉพาะผู้ใช้ของรอบนี้ — ฐานเดียวกันมีผู้ใช้ทดสอบของไฟล์อื่น และ `_` ใน LIKE คืออักขระใดก็ได้
    const testUsers = like(schema.users.id, `${RUN}%`);
    const ids = (await db.select({ id: schema.users.id }).from(schema.users).where(testUsers)).map((row) => row.id);
    if (ids.length === 0) return;
    const rows = await db
      .select({ id: schema.platformAdministrators.id })
      .from(schema.platformAdministrators)
      .where(inArray(schema.platformAdministrators.userId, ids));
    const adminIds = rows.map((row) => row.id);
    await db
      .delete(schema.auditEvents)
      .where(
        adminIds.length > 0
          ? or(inArray(schema.auditEvents.actorId, ids), inArray(schema.auditEvents.resourceId, adminIds))
          : inArray(schema.auditEvents.actorId, ids)
      );
    await db.delete(schema.platformAdministrators).where(inArray(schema.platformAdministrators.userId, ids));
    await db.delete(schema.users).where(inArray(schema.users.id, ids));
  }

  async function activeRowsOf(userId: string) {
    return await db
      .select({ id: schema.platformAdministrators.id })
      .from(schema.platformAdministrators)
      .where(and(eq(schema.platformAdministrators.userId, userId), isNull(schema.platformAdministrators.revokedAt)));
  }

  async function totals() {
    const [admins] = await db.select({ total: count() }).from(schema.platformAdministrators);
    const [audits] = await db.select({ total: count() }).from(schema.auditEvents);
    return { admins: admins.total, audits: audits.total };
  }

  beforeAll(async () => {
    db = (await import("@/db")).getDb();
    schema = await import("@/db/schema");
    mod = await import("@/server/platform-admin");
    await cleanup();
    await db.insert(schema.users).values([A, B, C, D, E]);
    // ผู้ดูแลคนแรกของชุดทดสอบ มาทางเดียวกับ break-glass คือไม่มีผู้มอบ
    const bootstrap = await mod.grantPlatformAdministrator({ email: A.email, grantedBy: null });
    expect(bootstrap.ok).toBe(true);
  });

  afterAll(async () => {
    if (db) await cleanup();
  });

  it("grants by an email typed in mixed case, and records who decided", async () => {
    const result = await mod.grantPlatformAdministrator({ email: `  ${B.email.toUpperCase()} `, grantedBy: A.id, note: "ผู้ช่วยดูแล" });
    expect(result).toMatchObject({ ok: true, userId: B.id, email: B.email, name: B.name });
    if (!result.ok) return;

    expect(await activeRowsOf(B.id)).toHaveLength(1);
    const [event] = await db
      .select({ actorId: schema.auditEvents.actorId, eventType: schema.auditEvents.eventType })
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.resourceId, result.administratorId));
    expect(event).toEqual({ actorId: A.id, eventType: "platform_admin.granted" });
  });

  it("refuses an email nobody has signed in with, and writes nothing", async () => {
    const before = await totals();
    const result = await mod.grantPlatformAdministrator({ email: `${RUN}_nobody@example.invalid`, grantedBy: A.id, note: "ไม่มีตัวตน" });
    expect(result).toEqual({ ok: false, reason: "unknown_user" });
    expect(await totals()).toEqual(before);
  });

  it("refuses when two accounts differ only by letter case", async () => {
    const twin = { id: `${RUN}_twin`, email: D.email.toUpperCase(), name: "บัญชีซ้ำ" };
    await db.insert(schema.users).values(twin);
    const result = await mod.grantPlatformAdministrator({ email: D.email, grantedBy: A.id, note: "อีเมลซ้ำ" });
    expect(result).toEqual({ ok: false, reason: "ambiguous_email" });
    await db.delete(schema.users).where(eq(schema.users.id, twin.id));
  });

  it("refuses a grant from someone who is not an administrator", async () => {
    const result = await mod.grantPlatformAdministrator({ email: D.email, grantedBy: E.id, note: "แอบมอบ" });
    expect(result).toEqual({ ok: false, reason: "actor_not_an_administrator" });
    expect(await activeRowsOf(D.id)).toHaveLength(0);
  });

  it("grants once when the same grant is sent twice at the same moment", async () => {
    const results = await Promise.all([
      mod.grantPlatformAdministrator({ email: C.email, grantedBy: A.id, note: "กดซ้ำ" }),
      mod.grantPlatformAdministrator({ email: C.email, grantedBy: A.id, note: "กดซ้ำ" })
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, reason: "already_an_administrator" }]);
    expect(await activeRowsOf(C.id)).toHaveLength(1);
  });

  it("refuses self-revocation while other administrators remain, and changes nothing", async () => {
    const before = await activeRowsOf(A.id);
    const result = await mod.revokePlatformAdministrator({ userId: A.id, revokedBy: A.id, note: "ถอนตัวเอง" });
    expect(result).toEqual({ ok: false, reason: "cannot_revoke_self" });
    expect(await activeRowsOf(A.id)).toEqual(before);
  });

  it("leaves exactly one of two administrators who revoke each other at once", async () => {
    const results = await Promise.all([
      mod.revokePlatformAdministrator({ userId: C.id, revokedBy: B.id, note: "ถอนกันเอง" }),
      mod.revokePlatformAdministrator({ userId: B.id, revokedBy: C.id, note: "ถอนกันเอง" })
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, reason: "actor_not_an_administrator" }]);

    const remaining = (await activeRowsOf(B.id)).length + (await activeRowsOf(C.id)).length;
    expect(remaining).toBe(1);
  });

  it("keeps the revoked row, stamps who revoked it, and names the email in the audit", async () => {
    const survivor = (await activeRowsOf(B.id)).length > 0 ? B : C;
    const result = await mod.revokePlatformAdministrator({ userId: survivor.id, revokedBy: A.id, note: "ย้ายงาน" });
    expect(result).toEqual({ ok: true });

    const rows = await db
      .select({ revokedAt: schema.platformAdministrators.revokedAt, revokedBy: schema.platformAdministrators.revokedBy })
      .from(schema.platformAdministrators)
      .where(eq(schema.platformAdministrators.userId, survivor.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].revokedAt).toBeInstanceOf(Date);
    expect(rows[0].revokedBy).toBe(A.id);

    const events = await db
      .select({ metadata: schema.auditEvents.metadata })
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.eventType, "platform_admin.revoked"), eq(schema.auditEvents.actorId, A.id)));
    expect(events.map((event) => event.metadata)).toContainEqual({
      revokedUserId: survivor.id,
      email: survivor.email,
      note: "ย้ายงาน"
    });
  });

  it("refuses to revoke the last administrator", async () => {
    // ฐาน fresh ไม่มีผู้ดูแลจริง A จึงเป็นคนสุดท้าย · ถ้ารันบนฐานที่มีผู้ดูแลอื่น ข้อนี้จะตอบว่าถอนตัวเองไม่ได้
    const others = await db
      .select({ userId: schema.platformAdministrators.userId })
      .from(schema.platformAdministrators)
      .where(isNull(schema.platformAdministrators.revokedAt));
    const someoneElse = others.some((row) => row.userId !== A.id);

    const result = await mod.revokePlatformAdministrator({ userId: A.id, revokedBy: A.id, note: "คนสุดท้าย" });
    expect(result).toEqual({ ok: false, reason: someoneElse ? "cannot_revoke_self" : "last_administrator" });
    expect(await activeRowsOf(A.id)).toHaveLength(1);
  });

  it("reads every grant, newest first, with the active ones separated", async () => {
    const result = await mod.readAdministratorsForAdmin();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ours = result.history.filter((row) => row.userId.startsWith(RUN));
    expect(ours.map((row) => row.userId).sort()).toEqual([A.id, B.id, C.id].sort());
    expect(result.active.some((row) => row.userId === A.id)).toBe(true);
    const a = ours.find((row) => row.userId === A.id);
    expect(a?.grantedByEmail).toBeNull();
    const times = result.history.map((row) => row.grantedAt.getTime());
    expect([...times].sort((x, y) => y - x)).toEqual(times);
  });
});
