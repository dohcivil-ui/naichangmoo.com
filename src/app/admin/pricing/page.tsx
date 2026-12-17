import { AdminCard, AdminEmpty, AdminGrid, AdminTable } from "@/components/admin/admin-card";
import { PriceForm } from "@/components/admin/price-form";
import { Button } from "@/components/platform/button";
import {
  dayPassBreakEvenDays,
  formatBaht,
  perDayBaht,
  priceKeyLabel,
  priceKeyUnit,
  PRICE_KEYS,
  taxBaseBaht,
  yearlySaving,
  type PriceBook,
  type PriceKey
} from "@/lib/pricing";
import { formatThaiDateTime } from "@/lib/thai-format";
import { resolvePlatformAdmin } from "@/server/platform-admin";
import { readPricingForAdmin, type PriceChange } from "@/server/platform-pricing";

/**
 * ราคาและสิทธิ์ (IP-085, ADR 0027) — ราคาที่บันทึกที่นี่คือราคาที่หน้า `/pricing` แสดงทันที
 * กติกาความสัมพันธ์ของราคาตาม ADR 0011 ตรวจที่เซิร์ฟเวอร์ตอนบันทึก ไม่ใช่ที่หน้าจอ ·
 * ตรวจสิทธิ์ซ้ำแม้ layout จะกันแล้ว เพราะหน้าเป็นประตูของตัวเอง
 */
export default async function AdminPricingPage() {
  const auth = await resolvePlatformAdmin();
  if (!auth.ok) return <AdminCard title="ไม่มีสิทธิ์เข้าถึงหน้านี้" tone="warning" />;

  const result = await readPricingForAdmin();

  if (!result.ok) {
    return (
      <AdminCard title="อ่านราคาไม่ได้" tone="warning">
        <AdminEmpty>
          ระบบเชื่อมต่อฐานข้อมูลไม่สำเร็จ หรือตารางราคาไม่ครบสามรายการ
          ระหว่างนี้หน้าราคาจะไม่แสดงตัวเลขราคา ซึ่งเป็นพฤติกรรมที่ตั้งใจ
        </AdminEmpty>
      </AdminCard>
    );
  }

  const book = Object.fromEntries(result.prices.map((price) => [price.key, price.amountBaht])) as PriceBook;
  const saving = yearlySaving(book);
  const derived: { key: string; label: string; value: string }[] = [
    { key: "perday-monthly", label: "เฉลี่ยต่อวัน รายเดือน", value: `${formatBaht(perDayBaht(book.vip_monthly, "monthly"))} บาท` },
    { key: "perday-yearly", label: "เฉลี่ยต่อวัน รายปี", value: `${formatBaht(perDayBaht(book.vip_yearly, "yearly"))} บาท` },
    { key: "saving", label: "ประหยัดเมื่อจ่ายรายปี", value: `${formatBaht(saving.baht)} บาท (${formatBaht(saving.percent, 1)}%)` },
    {
      key: "tax-base",
      label: "ฐานภาษี รายเดือน / รายปี",
      value: `${formatBaht(taxBaseBaht(book.vip_monthly))} / ${formatBaht(taxBaseBaht(book.vip_yearly))} บาท`
    },
    { key: "break-even", label: "บัตรรายวันคุ้มทุนเมื่อเทียบรายเดือน", value: `${dayPassBreakEvenDays(book)} วัน` }
  ];

  const itemLabel = (key: string) => ((PRICE_KEYS as readonly string[]).includes(key) ? priceKeyLabel[key as PriceKey] : "ทุกรายการ");
  const amountText = (amount: number | null) => (amount === null ? "—" : formatBaht(amount));

  return (
    <>
      <AdminCard title="ราคาที่บันทึกที่นี่คือราคาที่หน้าราคาแสดงทันที" tone="note">
        <p>
          ทุกราคาเป็นราคารวมภาษีมูลค่าเพิ่มแล้ว และเป็นจำนวนเต็มบาท{" "}
          <strong>ยังไม่เปิดรับชำระเงินผ่านเว็บไซต์</strong> ตาม ADR 0011 หน้าราคาเพียงแถลงราคา
        </p>
        <p>
          ถ้าจะลดราคาชั่วคราว ให้ใช้เมนูช่วงลดราคา ไม่ใช่แก้ราคาปกติ ช่วงลดราคาหมดอายุเอง
          ส่วนราคาปกติที่แก้ที่นี่จะค้างอยู่จนกว่าจะมีคนแก้อีกครั้ง
        </p>
      </AdminCard>

      <AdminGrid columns={3}>
        {result.prices.map((price) => (
          <AdminCard
            key={price.key}
            title={priceKeyLabel[price.key]}
            description={`ราคาปัจจุบัน ${formatBaht(price.amountBaht)} บาท${priceKeyUnit[price.key]} · แก้ล่าสุด ${formatThaiDateTime(price.updatedAt) ?? "—"} โดย ${price.updatedByEmail ?? "ค่าตั้งต้นตอนติดตั้ง"}`}
          >
            <PriceForm priceKey={price.key} amountBaht={price.amountBaht} />
          </AdminCard>
        ))}
      </AdminGrid>

      <AdminCard
        title="ตัวเลขที่หน้าราคาคำนวณจากชุดนี้"
        description="คำนวณด้วยฟังก์ชันเดียวกับหน้าราคา จากราคาปกติ ไม่รวมช่วงลดราคา"
      >
        <AdminTable
          columns={[
            { key: "label", header: "รายการ", render: (row: (typeof derived)[number]) => row.label },
            { key: "value", header: "ค่า", numeric: true, render: (row) => row.value }
          ]}
          rows={derived}
          rowKey={(row) => row.key}
          empty="ยังไม่มีตัวเลข"
        />
      </AdminCard>

      <AdminCard title="ข้อความของแต่ละระดับสิทธิ์" tone="note">
        <p>
          ชื่อ คำอธิบาย และจุดเด่นของสี่ระดับสิทธิ์ยังอยู่ในโค้ดและมีเทสต์เฝ้า การย้ายมาแก้จากหน้านี้เป็นงานแยก
          (IP-079) ยังไม่เปิด
        </p>
      </AdminCard>

      <AdminCard
        title="ประวัติการแก้ราคา"
        description="สิบรายการล่าสุด"
        footer={
          <Button tone="quiet" href="/admin/audit?kind=pricing">
            ดูทั้งหมด
          </Button>
        }
      >
        <AdminTable
          columns={[
            { key: "when", header: "เมื่อ", render: (row: PriceChange) => formatThaiDateTime(row.createdAt) ?? "—" },
            { key: "item", header: "รายการ", render: (row) => itemLabel(row.key) },
            { key: "change", header: "ก่อน → หลัง", numeric: true, render: (row) => `${amountText(row.before)} → ${amountText(row.after)}` },
            { key: "reason", header: "เหตุผล", render: (row) => row.reason || "—" },
            { key: "actor", header: "ผู้ทำ", render: (row) => row.actorEmail ?? "ค่าตั้งต้นตอนติดตั้ง" }
          ]}
          rows={result.recent}
          rowKey={(row) => row.id}
          empty="ยังไม่มีการแก้ราคา"
        />
      </AdminCard>
    </>
  );
}
