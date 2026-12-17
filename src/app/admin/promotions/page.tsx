import { AdminCard, AdminEmpty, AdminGrid, AdminTable } from "@/components/admin/admin-card";
import { CancelPromotionForm, CreatePromotionForm } from "@/components/admin/promotion-forms";
import { formatBaht, priceKeyLabel, type PromotionStatus } from "@/lib/pricing";
import { formatThaiDateLong, todayIsoBangkok } from "@/lib/thai-date";
import { formatThaiDateTime } from "@/lib/thai-format";
import { resolvePlatformAdmin } from "@/server/platform-admin";
import { readPromotionsForAdmin, type AdminPromotion } from "@/server/platform-pricing";

const STATUS_LABEL: Record<PromotionStatus, string> = {
  active: "กำลังใช้",
  upcoming: "ยังไม่เริ่ม",
  ended: "จบแล้ว",
  cancelled: "ถูกยกเลิก"
};

const dayText = (iso: string) => formatThaiDateLong(iso) ?? iso;

/**
 * ช่วงลดราคา (IP-085, ADR 0027) — มีวันเริ่มและวันสิ้นสุดเสมอ หมดอายุเอง ห้ามซ้อนต่อรายการ (บังคับที่ฐาน)
 * แก้ไม่ได้ ต้องยกเลิกแล้วตั้งใหม่ · ตรวจสิทธิ์ซ้ำแม้ layout จะกันแล้ว เพราะหน้าเป็นประตูของตัวเอง
 */
export default async function AdminPromotionsPage() {
  const auth = await resolvePlatformAdmin();
  if (!auth.ok) return <AdminCard title="ไม่มีสิทธิ์เข้าถึงหน้านี้" tone="warning" />;

  const result = await readPromotionsForAdmin();

  if (!result.ok) {
    return (
      <AdminCard title="อ่านช่วงลดราคาไม่ได้" tone="warning">
        <AdminEmpty>
          ระบบเชื่อมต่อฐานข้อมูลไม่สำเร็จ หน้านี้จึงไม่แสดงรายการและไม่เปิดให้ตั้งหรือยกเลิกช่วงลดราคา
          ระหว่างนี้หน้าราคาจะไม่แสดงตัวเลขราคา ซึ่งเป็นพฤติกรรมที่ตั้งใจ
        </AdminEmpty>
      </AdminCard>
    );
  }

  const columns = [
    { key: "label", header: "ชื่อ", render: (row: AdminPromotion) => row.label },
    { key: "target", header: "ใช้กับ", render: (row: AdminPromotion) => priceKeyLabel[row.target] ?? row.target },
    { key: "promo", header: "ราคาช่วงลด", numeric: true, render: (row: AdminPromotion) => formatBaht(row.promoPriceBaht) },
    {
      key: "standard",
      header: "ราคาปกติ",
      numeric: true,
      render: (row: AdminPromotion) => (row.standardPriceBaht === null ? "—" : formatBaht(row.standardPriceBaht))
    },
    { key: "starts", header: "เริ่ม", render: (row: AdminPromotion) => dayText(todayIsoBangkok(row.startsAt)) },
    { key: "last", header: "วันสุดท้าย", render: (row: AdminPromotion) => dayText(row.lastDayIso) },
    { key: "status", header: "สถานะ", render: (row: AdminPromotion) => STATUS_LABEL[row.status] },
    { key: "createdBy", header: "ตั้งโดย", render: (row: AdminPromotion) => row.createdByEmail ?? "—" }
  ];

  return (
    <>
      <AdminCard title="ช่วงลดราคาหมดอายุเอง" tone="note">
        <p>
          ทุกช่วงมีวันเริ่มและวันสิ้นสุดเสมอ นับทั้งวันตามเวลาไทย และรายการเดียวกันซ้อนช่วงกันไม่ได้
          พ้นวันสุดท้ายแล้วหน้าราคากลับเป็นราคาปกติเองโดยไม่ต้องมีใครแก้
        </p>
        <p>
          หน้าราคาแสดงราคาปกติแบบขีดฆ่าคู่กับราคาช่วงลดและชื่อช่วง <strong>ชื่อที่พิมพ์คือข้อความที่ลูกค้าเห็น</strong>{" "}
          ช่วงที่ตั้งแล้วแก้ไม่ได้ ถ้าต้องเปลี่ยนให้ยกเลิกแล้วตั้งใหม่
        </p>
      </AdminCard>

      <AdminCard title="ที่กำลังใช้และที่ตั้งไว้ล่วงหน้า">
        <AdminTable columns={columns} rows={result.current} rowKey={(row) => row.id} empty="ยังไม่มีช่วงลดราคา หน้าราคาแสดงราคาปกติ" />
      </AdminCard>

      {result.current.length > 0 ? (
        <AdminGrid columns={2}>
          {result.current.map((promotion) => (
            <AdminCard
              key={promotion.id}
              title={`ยกเลิก ${promotion.label}`}
              description={`${priceKeyLabel[promotion.target] ?? promotion.target} · ${formatBaht(promotion.promoPriceBaht)} บาท · ${dayText(todayIsoBangkok(promotion.startsAt))} ถึง ${dayText(promotion.lastDayIso)}`}
            >
              <CancelPromotionForm id={promotion.id} />
            </AdminCard>
          ))}
        </AdminGrid>
      ) : null}

      <AdminCard
        title="ตั้งช่วงลดราคาใหม่"
        description="ราคาช่วงลดต้องต่ำกว่าราคาปกติ วันเริ่มต้องเป็นวันนี้หรือหลังจากนี้ และยาวได้ไม่เกิน 366 วัน"
      >
        <CreatePromotionForm />
      </AdminCard>

      <AdminCard title="ที่จบแล้วหรือถูกยกเลิก" description="ยี่สิบรายการล่าสุด แถวที่ยกเลิกไม่ถูกลบ">
        <AdminTable
          columns={[
            ...columns,
            {
              key: "cancelled",
              header: "ยกเลิกเมื่อ / โดย",
              render: (row: AdminPromotion) =>
                row.cancelledAt ? `${formatThaiDateTime(row.cancelledAt) ?? "—"} · ${row.cancelledByEmail ?? "—"}` : "—"
            }
          ]}
          rows={result.past}
          rowKey={(row) => row.id}
          empty="ยังไม่มีช่วงลดราคาที่จบแล้ว"
        />
      </AdminCard>
    </>
  );
}
