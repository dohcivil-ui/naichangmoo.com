import { count, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { auditEvents, organizations, users } from "@/db/schema";

/**
 * บันทึกการเปลี่ยนแปลงของหลังบ้าน (IP-244) — สิ่งที่ผู้ดูแลทำ และไม่มีอะไรอื่น
 *
 * **กรองด้วยรายการอนุญาตตามประเภทเหตุการณ์ ไม่ใช่ดูแค่ว่าแถวไม่มีองค์กร** ตัวกรองเดิมของแดชบอร์ด
 * ถือว่า organization_id ว่าง = ระดับแพลตฟอร์ม แต่ `assistant-audit.ts` เขียน `ai.*` ด้วยองค์กรว่างได้
 * เมื่อสมาชิกยังไม่มีองค์กร ซึ่งเป็นกิจกรรมของลูกค้าที่หลุดผ่านตัวกรองนั้นมาได้ · รายการอนุญาตปิดรูนั้น
 * เพราะประเภทที่ไม่ได้ลงทะเบียนไว้ที่นี่จะไม่ถูกอ่านเลย ไม่ว่าแถวจะผูกองค์กรหรือไม่
 *
 * ผู้ดูแลที่เขียนเหตุการณ์ประเภทใหม่ต้องมาลงทะเบียนที่นี่ — `audit-log.test.ts` อ่าน source ของโมดูล
 * หลังบ้านแล้วแดงทันทีถ้าลืม
 */

export const AUDIT_PAGE_SIZE = 50;

export type AuditKind = "administrators" | "apps" | "channels" | "pricing" | "promotions" | "entitlements";

export const AUDIT_KINDS: Record<AuditKind, { label: string; eventTypes: readonly string[] }> = {
  administrators: {
    label: "ผู้ดูแลแพลตฟอร์ม",
    eventTypes: ["platform_admin.bootstrapped", "platform_admin.granted", "platform_admin.revoked"]
  },
  apps: {
    label: "ทะเบียนแอป",
    eventTypes: [
      "app.announced_by_administrator",
      "app.announcement_revoked_by_administrator",
      "app.expected_open_month_set_by_administrator"
    ]
  },
  channels: {
    label: "ช่องทางติดต่อ",
    eventTypes: ["platform.channel_set_by_administrator"]
  },
  pricing: {
    label: "ราคา",
    eventTypes: ["price.set_by_administrator", "price.seeded_by_migration"]
  },
  promotions: {
    label: "ช่วงลดราคา",
    eventTypes: ["price_promotion.created_by_administrator", "price_promotion.cancelled_by_administrator"]
  },
  entitlements: {
    label: "สิทธิ์การใช้งานของลูกค้า",
    eventTypes: ["entitlement.changed_by_administrator"]
  }
};

/** เหตุการณ์ที่ผูก org ได้เพราะผู้ดูแลเป็นคนทำ (ADR 0013: สิทธิ์การใช้งาน ไม่ใช่ตัวงาน) */
export const ORG_SCOPED_ADMIN_EVENTS: readonly string[] = ["entitlement.changed_by_administrator"];

const AUDIT_KIND_ORDER = Object.keys(AUDIT_KINDS) as AuditKind[];

function isAuditKind(value: string): value is AuditKind {
  return (AUDIT_KIND_ORDER as string[]).includes(value);
}

function eventTypesOf(kind: AuditKind | null): string[] {
  if (kind) return [...AUDIT_KINDS[kind].eventTypes];
  return AUDIT_KIND_ORDER.flatMap((key) => AUDIT_KINDS[key].eventTypes);
}

function auditKindOfEvent(eventType: string): AuditKind | null {
  return AUDIT_KIND_ORDER.find((key) => AUDIT_KINDS[key].eventTypes.includes(eventType)) ?? null;
}

/**
 * `event_type IN (...) AND (organization_id IS NULL OR event_type IN ORG_SCOPED_ADMIN_EVENTS)`
 *
 * เงื่อนไขที่สองกันแถวที่รูปผิด — ประเภทของผู้ดูแลที่ปกติไม่ผูกองค์กร แต่มีแถวที่ผูก — ไม่ให้โผล่
 * ส่วนการแก้สิทธิ์ของลูกค้าผูกองค์กรเสมอ และเป็นการกระทำของผู้ดูแลที่ ADR 0013 ให้ audit เป็นตัวจำกัด
 */
export function platformAuditPredicate(kind: AuditKind | null): SQL {
  return sql`${inArray(auditEvents.eventType, eventTypesOf(kind))} and (${isNull(auditEvents.organizationId)} or ${inArray(
    auditEvents.eventType,
    [...ORG_SCOPED_ADMIN_EVENTS]
  )})`;
}

export function parseAuditQuery(params: { kind?: string; page?: string }): { kind: AuditKind | null; page: number } {
  const kind = params.kind && isAuditKind(params.kind) ? params.kind : null;
  const rawPage = params.page?.trim() ?? "";
  const parsed = /^\d+$/.test(rawPage) ? Number(rawPage) : Number.NaN;
  const page = Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : 1;
  return { kind, page };
}

export type AuditChange = { field: string; before: string; after: string };

const CHANGE_VALUE_LIMIT = 120;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatChangeValue(value: unknown): string {
  let text: string;
  if (value === null || value === undefined) text = "—";
  else if (typeof value === "string") text = value;
  else if (typeof value === "number" || typeof value === "boolean") text = String(value);
  else text = JSON.stringify(value) ?? "—";
  return text.length > CHANGE_VALUE_LIMIT ? `${text.slice(0, CHANGE_VALUE_LIMIT)}…` : text;
}

/** ก่อน → หลัง ต่อช่อง เฉพาะช่องที่ค่าต่างกัน · แถวเก่าถูกเขียนด้วยโค้ดคนละรุ่น จึงไม่เชื่อรูปและไม่โยน */
export function describeAuditChange(metadata: unknown): AuditChange[] {
  if (!isPlainObject(metadata)) return [];
  const before = metadata.before;
  const after = metadata.after;
  if (!isPlainObject(before) && !isPlainObject(after)) return [];

  const beforeObject = isPlainObject(before) ? before : {};
  const afterObject = isPlainObject(after) ? after : {};
  const fields = [...new Set([...Object.keys(beforeObject), ...Object.keys(afterObject)])];

  return fields.flatMap((field) => {
    const previous = beforeObject[field] ?? null;
    const next = afterObject[field] ?? null;
    if (JSON.stringify(previous) === JSON.stringify(next)) return [];
    return [{ field, before: formatChangeValue(previous), after: formatChangeValue(next) }];
  });
}

function readText(metadata: unknown, key: string): string | null {
  if (!isPlainObject(metadata)) return null;
  const value = metadata[key];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** `reason` ของหลังบ้านส่วนใหญ่ · `note` ของการมอบและถอนผู้ดูแล */
export function readAuditReason(metadata: unknown): string | null {
  return readText(metadata, "reason") ?? readText(metadata, "note");
}

export type AuditLogEntry = {
  id: string;
  eventType: string;
  kind: AuditKind;
  resourceType: string;
  resourceId: string;
  /** metadata.email ถ้ามี · ชื่อองค์กรถ้าเป็นเหตุการณ์สิทธิ์ · นอกนั้น resourceId */
  subject: string;
  createdAt: Date;
  actorEmail: string | null;
  reason: string | null;
  changes: AuditChange[];
};

export type AuditLogResult =
  | { ok: true; entries: AuditLogEntry[]; page: number; pageCount: number; total: number }
  | { ok: false; reason: "unavailable" };

export async function readPlatformAuditLog(input: { kind: AuditKind | null; page: number }): Promise<AuditLogResult> {
  try {
    const db = getDb();
    const predicate = platformAuditPredicate(input.kind);

    const [counted] = await db.select({ total: count() }).from(auditEvents).where(predicate);
    const total = counted?.total ?? 0;
    const pageCount = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE));
    const page = Math.min(Math.max(1, Math.floor(input.page) || 1), pageCount);

    const rows = await db
      .select({
        id: auditEvents.id,
        eventType: auditEvents.eventType,
        resourceType: auditEvents.resourceType,
        resourceId: auditEvents.resourceId,
        metadata: auditEvents.metadata,
        createdAt: auditEvents.createdAt,
        actorEmail: users.email,
        organizationName: organizations.name
      })
      .from(auditEvents)
      .leftJoin(users, eq(users.id, auditEvents.actorId))
      .leftJoin(organizations, eq(organizations.id, auditEvents.organizationId))
      .where(predicate)
      .orderBy(sql`${auditEvents.createdAt} desc`, sql`${auditEvents.id} desc`)
      .limit(AUDIT_PAGE_SIZE)
      .offset((page - 1) * AUDIT_PAGE_SIZE);

    const entries = rows.flatMap((row): AuditLogEntry[] => {
      const kind = auditKindOfEvent(row.eventType);
      if (!kind) return [];
      const subject =
        readText(row.metadata, "email") ??
        (ORG_SCOPED_ADMIN_EVENTS.includes(row.eventType) ? row.organizationName : null) ??
        row.resourceId;
      return [
        {
          id: row.id,
          eventType: row.eventType,
          kind,
          resourceType: row.resourceType,
          resourceId: row.resourceId,
          subject,
          createdAt: row.createdAt,
          actorEmail: row.actorEmail ?? null,
          reason: readAuditReason(row.metadata),
          changes: describeAuditChange(row.metadata)
        }
      ];
    });

    return { ok: true, entries, page, pageCount, total };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
