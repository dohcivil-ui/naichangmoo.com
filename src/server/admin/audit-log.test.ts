import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

/**
 * IP-244. หน้าบันทึกการเปลี่ยนแปลงอ่านด้วยรายการอนุญาตตามประเภท ข้อที่สำคัญที่สุดในไฟล์นี้คือ
 * ด่านทะเบียน: ผู้ดูแลเขียนเหตุการณ์ประเภทใหม่แล้วลืมลงทะเบียน เหตุการณ์นั้นจะเงียบหายจากหน้า
 * โดยไม่มีใครรู้ — เทสต์นี้ทำให้มันแดงแทน
 */

const getDb = vi.fn();
vi.mock("@/db", () => ({ getDb: () => getDb() }));

const {
  AUDIT_KINDS,
  ORG_SCOPED_ADMIN_EVENTS,
  describeAuditChange,
  parseAuditQuery,
  readAuditReason,
  readPlatformAuditLog
} = await import("@/server/admin/audit-log");

/** ตัดคอมเมนต์แบบเดียวกับ `closed-tables.test.ts` — คำอธิบายในคอมเมนต์ไม่ใช่เหตุการณ์ที่ถูกเขียน */
function stripComments(source: string): string {
  const withoutBlocks = source.replace(/\/\*[\s\S]*?\*\//g, " ");
  return withoutBlocks
    .split("\n")
    .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");
}

const registered = Object.values(AUDIT_KINDS).flatMap((kind) => kind.eventTypes);

describe("parseAuditQuery", () => {
  it("keeps a known kind and a whole page number", () => {
    expect(parseAuditQuery({ kind: "apps", page: "3" })).toEqual({ kind: "apps", page: 3 });
  });

  it("treats a missing or unknown kind as every kind", () => {
    expect(parseAuditQuery({})).toEqual({ kind: null, page: 1 });
    expect(parseAuditQuery({ kind: "projects" })).toEqual({ kind: null, page: 1 });
    expect(parseAuditQuery({ kind: "toString" })).toEqual({ kind: null, page: 1 });
  });

  it.each(["0", "-1", "1.5", "abc", "", "1e3", "99999999999999999999"])("falls back to page 1 for %j", (page) => {
    expect(parseAuditQuery({ page }).page).toBe(1);
  });
});

describe("describeAuditChange", () => {
  it("reads a first announcement, whose before is null", () => {
    expect(
      describeAuditChange({
        reason: "เปิดตัว",
        before: null,
        after: { access: "free", open: true, availabilityNote: null, announced: true }
      })
    ).toEqual([
      { field: "access", before: "—", after: "free" },
      { field: "open", before: "—", after: "true" },
      { field: "announced", before: "—", after: "true" }
    ]);
  });

  it("shows a cleared month as a dash, not as a missing row", () => {
    expect(
      describeAuditChange({ before: { expectedOpenMonth: "2027-01" }, after: { expectedOpenMonth: null } })
    ).toEqual([{ field: "expectedOpenMonth", before: "2027-01", after: "—" }]);
  });

  it("returns only fields whose value changed", () => {
    expect(
      describeAuditChange({ before: { state: "trial", endsAt: null }, after: { state: "active", endsAt: null } })
    ).toEqual([{ field: "state", before: "trial", after: "active" }]);
  });

  it.each([null, undefined, "text", 42, [], { reason: "x" }, { before: "a", after: "b" }])(
    "returns nothing for metadata shaped %j",
    (metadata) => {
      expect(describeAuditChange(metadata)).toEqual([]);
    }
  );

  it("cuts a long value at 120 characters", () => {
    const long = "ก".repeat(300);
    const [change] = describeAuditChange({ before: { value: null }, after: { value: long } });
    expect(change.after).toBe(`${"ก".repeat(120)}…`);
  });

  it("writes an object value as JSON", () => {
    expect(describeAuditChange({ before: {}, after: { tags: ["a", "b"] } })).toEqual([
      { field: "tags", before: "—", after: '["a","b"]' }
    ]);
  });
});

describe("readAuditReason", () => {
  it("prefers reason, then note, and ignores blanks", () => {
    expect(readAuditReason({ reason: "แก้ราคา", note: "อื่น" })).toBe("แก้ราคา");
    expect(readAuditReason({ note: "มอบให้ผู้ช่วย" })).toBe("มอบให้ผู้ช่วย");
    expect(readAuditReason({ reason: "   ", note: null })).toBeNull();
    expect(readAuditReason("not an object")).toBeNull();
  });
});

describe("the registry", () => {
  it("names each event type in exactly one kind", () => {
    expect(new Set(registered).size).toBe(registered.length);
  });

  it("holds every org-scoped exception inside the registry", () => {
    for (const eventType of ORG_SCOPED_ADMIN_EVENTS) expect(registered).toContain(eventType);
  });

  it("registers no event type that belongs to a customer's work", () => {
    const customerPrefixes = ["takeoff.", "project.", "drawing.", "estimate_revision.", "boq_items.", "price_set.", "ai."];
    const offenders = registered.filter((eventType) => customerPrefixes.some((prefix) => eventType.startsWith(prefix)));
    expect(offenders).toEqual([]);
  });

  const ADMIN_WRITERS = [
    "src/server/platform-admin.ts",
    "src/server/app-registry.ts",
    "src/server/platform-channels.ts",
    "src/server/platform-pricing.ts",
    "src/server/admin/entitlement-admin.ts"
  ];

  it.each(ADMIN_WRITERS)("%s writes no event type the registry does not know", (file) => {
    const source = stripComments(readFileSync(file, "utf8"));
    const written = [
      ...source.matchAll(/"((?:platform_admin|app|platform|entitlement|price|price_promotion)\.[a-z_]+)"/g)
    ].map((match) => match[1]);
    expect(written.length).toBeGreaterThan(0);
    expect(written.filter((eventType) => !registered.includes(eventType))).toEqual([]);
  });
});

describe("readPlatformAuditLog fails quietly", () => {
  it("returns unavailable when the database cannot be opened", async () => {
    getDb.mockImplementation(() => {
      throw new Error("connection refused");
    });
    await expect(readPlatformAuditLog({ kind: null, page: 1 })).resolves.toEqual({ ok: false, reason: "unavailable" });
  });
});
