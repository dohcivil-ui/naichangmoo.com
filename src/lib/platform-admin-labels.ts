import type { EntitlementState } from "@/lib/entitlement";

/**
 * Thai labels for the enforced entitlement states, kept beside the back office rather than inside
 * the entitlement module: the states are policy and the wording is presentation, and mixing them
 * would put copy edits inside a file that decides what a user is allowed to do.
 */
export const entitlementStateLabel: Record<EntitlementState | string, string> = {
  trial: "ทดลองใช้งาน",
  active: "ใช้งานเต็มสิทธิ์",
  member_free: "สมาชิกใช้ฟรี",
  doh_staff_only: "บุคลากรกรมทางหลวง",
  expired_read_only: "ครบกำหนด เปิดดูได้อย่างเดียว",
  suspended: "ถูกระงับ",
  // The two states that only exist once an entitlement is resolved against the clock. The back
  // office reads stored states and never meets them; the member's own account panel reads
  // effective ones and does, so they are labelled here rather than in a second copy of this map.
  not_started: "ยังไม่ถึงวันเริ่ม",
  not_activated: "ยังไม่ได้เริ่มใช้งาน"
};

/**
 * คำไทยของเหตุการณ์ในบันทึกการเปลี่ยนแปลง (IP-244) · รหัสยังแสดงคู่กันเสมอ คำแปลจึงเป็นตัวช่วยอ่าน
 * ไม่ใช่สิ่งที่แทนรหัส · ประเภทที่ไม่มีคำแปลจะขึ้นเป็นรหัสอย่างเดียว ไม่หายจากตาราง
 */
export const auditEventLabel: Record<string, string> = {
  "platform_admin.bootstrapped": "มอบสิทธิ์ผู้ดูแลคนแรกด้วยสคริปต์",
  "platform_admin.granted": "มอบสิทธิ์ผู้ดูแล",
  "platform_admin.revoked": "ถอนสิทธิ์ผู้ดูแล",
  "app.announced_by_administrator": "ประกาศแอป",
  "app.announcement_revoked_by_administrator": "ถอนประกาศแอป",
  "app.expected_open_month_set_by_administrator": "ตั้งเดือนที่คาดว่าเปิด",
  "platform.channel_set_by_administrator": "แก้ช่องทางติดต่อ",
  "price.set_by_administrator": "แก้ราคา",
  "price.seeded_by_migration": "ใส่ราคาตั้งต้นตอนติดตั้ง",
  "price_promotion.created_by_administrator": "ตั้งช่วงลดราคา",
  "price_promotion.cancelled_by_administrator": "ยกเลิกช่วงลดราคา",
  "entitlement.changed_by_administrator": "แก้สิทธิ์การใช้งานของลูกค้า"
};
