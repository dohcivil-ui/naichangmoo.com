import { describe, expect, it } from "vitest";
import { platformApps } from "./platform";

/**
 * หน้า `/apps/escalation-k` เป็นเส้นทางของตัวเองที่ชนะหน้ารวม `/apps/[slug]`
 * ถ้าทะเบียนในโค้ดเลิกชี้ที่อยู่นี้ ปุ่มทุกปุ่มที่พาไปแอปค่า K จะไปผิดที่โดยไม่มีอะไรแดง
 */
describe("ทะเบียนของแอปค่า K", () => {
  it("platformApps ของ escalation-k ยังชี้ /apps/escalation-k", () => {
    const app = platformApps.find((entry) => entry.slug === "escalation-k");
    expect(app).toBeDefined();
    expect(app?.href).toBe("/apps/escalation-k");
  });
});
