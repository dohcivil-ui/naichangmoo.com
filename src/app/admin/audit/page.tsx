import { Fragment } from "react";
import { AdminCard, AdminEmpty, AdminTable } from "@/components/admin/admin-card";
import { Button } from "@/components/platform/button";
import { auditEventLabel } from "@/lib/platform-admin-labels";
import { formatThaiDateTime } from "@/lib/thai-format";
import {
  AUDIT_KINDS,
  parseAuditQuery,
  readPlatformAuditLog,
  type AuditKind,
  type AuditLogEntry
} from "@/server/admin/audit-log";
import { resolvePlatformAdmin } from "@/server/platform-admin";

/**
 * บันทึกการเปลี่ยนแปลงของหลังบ้าน (IP-244) — อ่านอย่างเดียว ไม่มี server action
 *
 * แสดงเฉพาะสิ่งที่ผู้ดูแลทำ งานของลูกค้าถูกกรองออกที่ชั้นข้อมูลด้วยรายการอนุญาตตามประเภท
 * (`src/server/admin/audit-log.ts`) ไม่ใช่แค่ไม่แสดง · ตรวจสิทธิ์ซ้ำแม้ layout จะกันแล้ว
 * เพราะหน้าเป็นประตูของตัวเอง
 */
function auditHref(kind: AuditKind | null, page = 1): string {
  const params = new URLSearchParams();
  if (kind) params.set("kind", kind);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/admin/audit?${query}` : "/admin/audit";
}

export default async function AdminAuditPage({
  searchParams
}: {
  searchParams: Promise<{ kind?: string; page?: string }>;
}) {
  const auth = await resolvePlatformAdmin();
  if (!auth.ok) return <AdminCard title="ไม่มีสิทธิ์เข้าถึงหน้านี้" tone="warning" />;

  const query = parseAuditQuery(await searchParams);
  const result = await readPlatformAuditLog(query);

  const note = (
    <AdminCard title="หน้านี้แสดงเฉพาะสิ่งที่ผู้ดูแลทำ" tone="note">
      <p>
        แสดงการมอบและถอนผู้ดูแล ทะเบียนแอป ช่องทางติดต่อ ราคา ช่วงลดราคา และการแก้สิทธิ์การใช้งาน{" "}
        <strong>ไม่แสดงงานของลูกค้า</strong> ทั้งโครงการ แบบ รายการวัด บัญชีราคา และการใช้ผู้ช่วย ตาม ADR 0013
        และกรองออกที่ชั้นข้อมูล ไม่ใช่แค่ซ่อนจากหน้าจอ
      </p>
    </AdminCard>
  );

  if (!result.ok) {
    return (
      <AdminCard title="อ่านบันทึกการเปลี่ยนแปลงไม่ได้" tone="warning">
        <AdminEmpty>
          ระบบเชื่อมต่อฐานข้อมูลไม่สำเร็จ หน้านี้จึงไม่แสดงรายการใดเลย ลองใหม่อีกครั้งหรือตรวจการเชื่อมต่อฐานข้อมูล
        </AdminEmpty>
      </AdminCard>
    );
  }

  const filters: { kind: AuditKind | null; label: string }[] = [
    { kind: null, label: "ทั้งหมด" },
    ...(Object.keys(AUDIT_KINDS) as AuditKind[]).map((kind) => ({ kind, label: AUDIT_KINDS[kind].label }))
  ];

  const hasNewer = result.page > 1;
  const hasOlder = result.page < result.pageCount;

  return (
    <>
      {note}

      <AdminCard
        title="บันทึกการเปลี่ยนแปลง"
        description={`ทั้งหมด ${result.total.toLocaleString("th-TH")} รายการ · หน้า ${result.page.toLocaleString("th-TH")} จาก ${result.pageCount.toLocaleString("th-TH")}`}
        actions={filters.map((filter) => (
          <Button
            key={filter.kind ?? "all"}
            tone={filter.kind === query.kind ? "primary" : "quiet"}
            href={auditHref(filter.kind)}
          >
            {filter.label}
          </Button>
        ))}
        footer={
          hasNewer || hasOlder ? (
            <>
              {hasNewer ? (
                <Button tone="quiet" href={auditHref(query.kind, result.page - 1)}>
                  ใหม่กว่า
                </Button>
              ) : null}
              {hasOlder ? (
                <Button tone="quiet" href={auditHref(query.kind, result.page + 1)}>
                  เก่ากว่า
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      >
        <AdminTable
          columns={[
            {
              key: "when",
              header: "เมื่อ",
              render: (row: AuditLogEntry) => formatThaiDateTime(row.createdAt) ?? "—"
            },
            {
              key: "event",
              header: "เหตุการณ์",
              render: (row) => (
                <>
                  {auditEventLabel[row.eventType] ? <>{auditEventLabel[row.eventType]} </> : null}
                  <code>{row.eventType}</code>
                </>
              )
            },
            { key: "subject", header: "เรื่อง", render: (row) => row.subject },
            { key: "actor", header: "ผู้ทำ", render: (row) => row.actorEmail ?? "ระบบ" },
            { key: "reason", header: "เหตุผล", render: (row) => row.reason ?? "—" },
            {
              key: "changes",
              header: "ก่อน → หลัง",
              render: (row) =>
                row.changes.length === 0
                  ? "—"
                  : row.changes.map((change, index) => (
                      <Fragment key={change.field}>
                        {index > 0 ? <br /> : null}
                        {`${change.field}: ${change.before} → ${change.after}`}
                      </Fragment>
                    ))
            }
          ]}
          rows={result.entries}
          rowKey={(row) => row.id}
          empty="ยังไม่มีเหตุการณ์ในประเภทนี้"
        />
      </AdminCard>
    </>
  );
}
