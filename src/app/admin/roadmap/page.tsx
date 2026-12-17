import { AdminCard } from "@/components/admin/admin-card";
import { StatusConsole } from "@/components/admin/status-console";
import { resolvePlatformAdmin } from "@/server/platform-admin";
import { readProjectStatus } from "@/server/project-status";

export const dynamic = "force-dynamic";

/**
 * สถานะโครงการย้ายเข้าหลังบ้าน (คำสั่งเจ้าของงาน 2026-08-28) — โรดแมปกับเอกสารส่งต่องาน
 * เป็นครัวหลังบ้าน ไม่ใช่ของโชว์ลูกค้า URL สาธารณะเดิม (/roadmap) เป็น 404 ไปเลย
 * ไม่ redirect เพราะแม้แต่การเด้งก็เป็นการบอกว่ามีของอยู่
 *
 * **ยามต้องอยู่ที่หน้านี้เอง ไม่ใช่แค่ admin/layout.tsx** Next เรนเดอร์ layout กับ page คู่ขนาน
 * layout ที่ตอบหน้าปฏิเสธไม่ได้หยุด page — ข้อมูลของ page ยังติดไปใน payload ของ RSC
 * พบบนเว็บจริง 2026-12-17: คนที่ไม่ได้ล็อกอินได้โรดแมปทั้งก้อนจากหน้านี้ (ADR 0012)
 */
export default async function AdminRoadmapPage() {
  const auth = await resolvePlatformAdmin();
  if (!auth.ok) return <AdminCard title="ไม่มีสิทธิ์เข้าถึงหน้านี้" tone="warning" />;
  const initial = await readProjectStatus();
  return <StatusConsole initial={initial} />;
}
