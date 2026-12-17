import { AdminCard, AdminEmpty, AdminGrid, AdminTable } from "@/components/admin/admin-card";
import { GrantAdministratorForm, RevokeAdministratorForm } from "@/components/admin/administrator-forms";
import { formatThaiDateTime } from "@/lib/thai-format";
import { readAdministratorsForAdmin, resolvePlatformAdmin, type AdministratorRecord } from "@/server/platform-admin";

/**
 * ผู้ดูแลแพลตฟอร์ม (IP-245) — ดูรายชื่อ มอบ และถอนสิทธิ์
 *
 * ถอนตัวเองไม่ได้และคนสุดท้ายถอนไม่ได้ (ADR 0026) · หน้านี้ไม่แสดงฟอร์มในสองกรณีนั้นเพื่อความสะดวก
 * แต่ด่านจริงอยู่ที่เซิร์ฟเวอร์ภายในล็อก · ตรวจสิทธิ์ซ้ำแม้ layout จะกันแล้ว เพราะหน้าเป็นประตูของตัวเอง
 */
export default async function AdminAdministratorsPage() {
  const auth = await resolvePlatformAdmin();
  if (!auth.ok) return <AdminCard title="ไม่มีสิทธิ์เข้าถึงหน้านี้" tone="warning" />;

  const result = await readAdministratorsForAdmin();

  if (!result.ok) {
    return (
      <AdminCard title="อ่านรายชื่อผู้ดูแลไม่ได้" tone="warning">
        <AdminEmpty>
          ระบบเชื่อมต่อฐานข้อมูลไม่สำเร็จ หน้านี้จึงไม่แสดงรายชื่อและไม่เปิดให้มอบหรือถอนสิทธิ์ ลองใหม่อีกครั้งหรือตรวจการเชื่อมต่อฐานข้อมูล
        </AdminEmpty>
      </AdminCard>
    );
  }

  // แถวซ้ำของคนเดียวกันอาจมีจากก่อนมีล็อก การ์ดถอนจึงเป็นหนึ่งใบต่อคน ไม่ใช่ต่อแถว
  const activePeople = result.active.filter(
    (row, index, rows) => rows.findIndex((other) => other.userId === row.userId) === index
  );
  const isLastAdministrator = activePeople.length <= 1;

  return (
    <>
      <AdminCard title="สิทธิ์นี้ให้อะไร และไม่ให้อะไร" tone="note">
        <p>
          ผู้ดูแลแพลตฟอร์มดูแลเนื้อหาที่ลูกค้าเห็น ราคา ทะเบียนแอป และสิทธิ์การใช้งานของลูกค้าได้{" "}
          <strong>แต่เปิดงานของลูกค้าไม่ได้</strong> ทั้งโครงการ แบบ รายการวัด และชุดราคา ตาม ADR 0012 และ 0013
        </p>
        <p>
          ถอนสิทธิ์ของตัวเองไม่ได้ และผู้ดูแลคนสุดท้ายถอนไม่ได้ ถ้าต้องถอนใคร ให้มอบสิทธิ์ให้อีกคนก่อนแล้วให้คนนั้นถอน
          ถ้าต้องล้างผู้ดูแลทั้งหมดต้องทำที่ฐานข้อมูลโดยตรง
        </p>
      </AdminCard>

      <AdminCard title="ผู้ดูแลที่ยังมีสิทธิ์">
        <AdminTable
          columns={[
            { key: "name", header: "ชื่อ", render: (row: AdministratorRecord) => row.name },
            { key: "email", header: "อีเมล", render: (row) => row.email },
            { key: "granted", header: "ได้รับเมื่อ", render: (row) => formatThaiDateTime(row.grantedAt) ?? "—" },
            { key: "grantedBy", header: "มอบโดย", render: (row) => row.grantedByEmail ?? "สคริปต์เริ่มระบบ" },
            { key: "note", header: "หมายเหตุ", render: (row) => row.note ?? "—" }
          ]}
          rows={result.active}
          rowKey={(row) => row.id}
          empty="ยังไม่มีผู้ดูแลที่ยังมีสิทธิ์"
        />
      </AdminCard>

      <AdminGrid columns={2}>
        {activePeople.map((person) => (
          <AdminCard key={person.userId} title={`ถอนสิทธิ์ ${person.name}`} description={person.email}>
            {person.userId === auth.admin.userId ? (
              <AdminEmpty>บัญชีที่กำลังใช้อยู่ ถอนสิทธิ์ของตัวเองไม่ได้</AdminEmpty>
            ) : isLastAdministrator ? (
              <AdminEmpty>ผู้ดูแลคนสุดท้าย ถอนไม่ได้</AdminEmpty>
            ) : (
              <RevokeAdministratorForm userId={person.userId} />
            )}
          </AdminCard>
        ))}
      </AdminGrid>

      <AdminCard
        title="มอบสิทธิ์ให้สมาชิก"
        description="ต้องเป็นสมาชิกที่เคยเข้าสู่ระบบแล้วอย่างน้อยหนึ่งครั้ง การมอบทุกครั้งถูกเขียนลงบันทึกการเปลี่ยนแปลง"
      >
        <GrantAdministratorForm />
      </AdminCard>

      <AdminCard title="ประวัติการมอบและถอนทั้งหมด" description="แถวที่ถูกถอนไม่ถูกลบ เพื่อให้ตอบได้ว่าวันใดใครมีสิทธิ์">
        <AdminTable
          columns={[
            { key: "email", header: "อีเมล", render: (row: AdministratorRecord) => row.email },
            { key: "granted", header: "ได้รับเมื่อ", render: (row) => formatThaiDateTime(row.grantedAt) ?? "—" },
            { key: "grantedBy", header: "มอบโดย", render: (row) => row.grantedByEmail ?? "สคริปต์เริ่มระบบ" },
            { key: "revoked", header: "ถอนเมื่อ", render: (row) => formatThaiDateTime(row.revokedAt) ?? "—" },
            { key: "revokedBy", header: "ถอนโดย", render: (row) => (row.revokedAt ? (row.revokedByEmail ?? "—") : "—") },
            { key: "note", header: "หมายเหตุ", render: (row) => row.note ?? "—" }
          ]}
          rows={result.history}
          rowKey={(row) => row.id}
          empty="ยังไม่มีประวัติการมอบสิทธิ์"
        />
      </AdminCard>
    </>
  );
}
