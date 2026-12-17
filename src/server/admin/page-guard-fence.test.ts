import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * ทุกหน้าใต้ src/app/admin ต้องเรียก `resolvePlatformAdmin()` เอง ไม่ใช่พึ่ง admin/layout.tsx
 *
 * Next เรนเดอร์ layout กับ page คู่ขนาน layout ที่ตอบหน้าปฏิเสธจึงไม่ได้หยุด page — ข้อมูลที่
 * page อ่านยังติดไปใน payload ของ RSC · พบบนเว็บจริง 2026-12-17: คนที่ไม่ได้ล็อกอินเปิด /admin
 * แล้วได้ตัวนับกับแถวบันทึกล่าสุด และเปิด /admin/roadmap แล้วได้โรดแมปทั้งก้อน (ADR 0012)
 *
 * ด่านนี้อ่านซอร์ส เพราะสิ่งที่ต้องเป็นไปไม่ได้คือ "มีหน้าหลังบ้านที่ไม่ถามสิทธิ์" ไม่ใช่
 * "หน้าที่ทดสอบหนึ่งหน้าถูกปฏิเสธ" — แบบเดียวกับ closed-tables.test.ts
 */

const ADMIN_APP_ROOT = "src/app/admin";

function listPages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listPages(path);
    return name === "page.tsx" ? [path] : [];
  });
}

describe("every back-office page checks the administrator itself", () => {
  const pages = listPages(ADMIN_APP_ROOT);

  it("finds the back-office pages", () => {
    expect(pages.length).toBeGreaterThanOrEqual(5);
  });

  it.each(pages)("%s calls resolvePlatformAdmin before reading data", (page) => {
    const source = readFileSync(page, "utf8");
    const body = source.slice(source.indexOf("export default"));
    const guard = body.indexOf("resolvePlatformAdmin()");
    expect(guard, `${page} ไม่ได้เรียก resolvePlatformAdmin() ในตัวหน้า`).toBeGreaterThan(-1);

    // ห้ามมี await อื่นก่อนยาม — การอ่านข้อมูลก่อนตรวจสิทธิ์คือรูเดิมที่ด่านนี้กันไว้
    const firstAwait = body.indexOf("await ");
    expect(firstAwait, `${page} อ่านอะไรบางอย่างก่อนตรวจสิทธิ์`).toBe(guard - "await ".length);
  });
});
