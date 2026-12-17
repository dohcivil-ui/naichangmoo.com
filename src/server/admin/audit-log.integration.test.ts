import { randomUUID } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * IP-244. หน้าบันทึกการเปลี่ยนแปลงกับฐานข้อมูลจริง
 *
 * เปิดด้วยธงเสมอ และ **ไม่อ่าน `.env`** ต่างจาก integration test เดิมโดยตั้งใจ — repo นี้อยู่บนเครื่องจริง
 * `.env` ของเครื่องจึงชี้ฐานจริง · ต้องตั้ง DATABASE_URL เองทุกครั้ง และด่านข้างล่างปฏิเสธฐานที่ไม่ใช่
 * ฐานทดสอบในเครื่อง
 *   ADMIN_DB_TESTS=1 DATABASE_URL=postgresql://...@127.0.0.1:.../fresh pnpm vitest run <ไฟล์นี้>
 *
 * ทุกแถวที่ไฟล์นี้สร้างใช้ resourceId/id ขึ้นต้นด้วย test_audit_ แล้วลบทิ้งท้ายเทสต์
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

const RUN = `test_audit_${randomUUID()}`;
const ORG_ID = `${RUN}_org`;

describe.skipIf(!enabled)("บันทึกการเปลี่ยนแปลงอ่านเฉพาะสิ่งที่ผู้ดูแลทำ", () => {
  let db: ReturnType<typeof import("@/db").getDb>;
  let schema: typeof import("@/db/schema");
  let mod: typeof import("@/server/admin/audit-log");

  async function cleanup() {
    await db.delete(schema.auditEvents).where(like(schema.auditEvents.resourceId, "test_audit_%"));
    await db.delete(schema.organizations).where(like(schema.organizations.id, "test_audit_%"));
  }

  beforeAll(async () => {
    db = (await import("@/db")).getDb();
    schema = await import("@/db/schema");
    mod = await import("@/server/admin/audit-log");
    await cleanup();
    await db.insert(schema.organizations).values({ id: ORG_ID, kind: "personal", name: "องค์กรทดสอบบันทึก" });
  });

  afterAll(async () => {
    if (db) await cleanup();
  });

  async function readAllIds(kind: Parameters<typeof mod.readPlatformAuditLog>[0]["kind"]) {
    const ids: string[] = [];
    let page = 1;
    for (;;) {
      const result = await mod.readPlatformAuditLog({ kind, page });
      if (!result.ok) throw new Error("อ่านบันทึกไม่ได้");
      ids.push(...result.entries.map((entry) => entry.id));
      if (result.page >= result.pageCount) return ids;
      page += 1;
    }
  }

  it("shows administrator events and entitlement changes, and nothing of a customer's work", async () => {
    const at = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const row = (suffix: string, eventType: string, organizationId: string | null) => ({
      id: `${RUN}_${suffix}`,
      organizationId,
      actorId: null,
      eventType,
      resourceType: "test",
      resourceId: `${RUN}_${suffix}`,
      metadata: { reason: "ทดสอบ", before: { value: "a" }, after: { value: "b" } },
      createdAt: at
    });

    await db.insert(schema.auditEvents).values([
      row("a", "app.announced_by_administrator", null),
      row("b", "takeoff.item_added", ORG_ID),
      row("c", "ai.accepted", null),
      row("d", "entitlement.changed_by_administrator", ORG_ID),
      row("e", "app.announced_by_administrator", ORG_ID)
    ]);

    const ids = await readAllIds(null);
    expect(ids).toContain(`${RUN}_a`);
    expect(ids).toContain(`${RUN}_d`);
    expect(ids).not.toContain(`${RUN}_b`);
    expect(ids).not.toContain(`${RUN}_c`);
    expect(ids).not.toContain(`${RUN}_e`);

    const entitlementPage = await mod.readPlatformAuditLog({ kind: "entitlements", page: 1 });
    if (!entitlementPage.ok) throw new Error("อ่านบันทึกไม่ได้");
    const entitlementEntry = entitlementPage.entries.find((entry) => entry.id === `${RUN}_d`);
    expect(entitlementEntry?.subject).toBe("องค์กรทดสอบบันทึก");
    expect(entitlementEntry?.reason).toBe("ทดสอบ");
    expect(entitlementEntry?.changes).toEqual([{ field: "value", before: "a", after: "b" }]);

    // ตัวกรองเดียวกันบนแดชบอร์ด (D13)
    const { readRecentPlatformAudit } = await import("@/server/platform-admin-metrics");
    const recent = (await readRecentPlatformAudit(50)).map((event) => event.id);
    expect(recent).not.toContain(`${RUN}_c`);
    expect(recent).not.toContain(`${RUN}_b`);

    await db.delete(schema.auditEvents).where(like(schema.auditEvents.resourceId, `${RUN}_%`));
  });

  it("pages fifty at a time, newest first, without repeating a row", async () => {
    const base = Date.now() + 2 * 24 * 60 * 60 * 1000;
    await db.insert(schema.auditEvents).values(
      Array.from({ length: 51 }, (_, index) => ({
        id: `${RUN}_page_${String(index).padStart(2, "0")}`,
        organizationId: null,
        actorId: null,
        eventType: "platform.channel_set_by_administrator",
        resourceType: "platform_channel",
        resourceId: `${RUN}_page_${index}`,
        metadata: { reason: "ทดสอบหน้า", before: { value: null }, after: { value: String(index) } },
        createdAt: new Date(base + index * 1000)
      }))
    );

    const first = await mod.readPlatformAuditLog({ kind: "channels", page: 1 });
    const second = await mod.readPlatformAuditLog({ kind: "channels", page: 2 });
    if (!first.ok || !second.ok) throw new Error("อ่านบันทึกไม่ได้");

    expect(first.entries).toHaveLength(50);
    expect(first.total).toBeGreaterThanOrEqual(51);
    expect(first.pageCount).toBeGreaterThanOrEqual(2);
    expect(first.entries[0].id).toBe(`${RUN}_page_50`);
    expect(first.entries[49].id).toBe(`${RUN}_page_01`);
    const times = first.entries.map((entry) => entry.createdAt.getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);

    const firstIds = new Set(first.entries.map((entry) => entry.id));
    expect(second.entries.some((entry) => firstIds.has(entry.id))).toBe(false);
    expect(second.entries[0].id).toBe(`${RUN}_page_00`);

    // หน้าที่เกินถูกดึงลงมาหน้าสุดท้าย ไม่ใช่หน้าว่าง
    const beyond = await mod.readPlatformAuditLog({ kind: "channels", page: 10_000 });
    if (!beyond.ok) throw new Error("อ่านบันทึกไม่ได้");
    expect(beyond.page).toBe(beyond.pageCount);
    expect(beyond.entries.length).toBeGreaterThan(0);
  });

  it("leaves nothing behind", async () => {
    await cleanup();
    const left = await db.select({ id: schema.organizations.id }).from(schema.organizations).where(eq(schema.organizations.id, ORG_ID));
    expect(left).toEqual([]);
  });
});
