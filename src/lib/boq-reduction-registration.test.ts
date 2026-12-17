import { describe, expect, it } from "vitest";
import { landingShelves, updateSlides } from "@/lib/landing-v4-data";
import { platformApps } from "@/lib/platform";

/**
 * แอปปรับลดราคา BOQ (ว 651) อยู่ในทะเบียนและมีหน้าร้าน แต่เจ้าของงานสั่งว่ายังไม่ขึ้นหน้าแรก
 * ตัวนับแอปบนหน้าแรกนับจากการ์ดบนเชลฟ์ จึงต้องไม่มี slug นี้บนเชลฟ์และสไลด์
 */
const SLUG = "boq-reduction";

describe("การลงทะเบียนแอปปรับลดราคา BOQ", () => {
  it("ไม่อยู่บนเชลฟ์ของหน้าแรก", () => {
    const slugs = landingShelves.flatMap((shelf) => shelf.entries).flatMap((entry) => (entry.kind === "app" ? [entry.slug] : []));
    expect(slugs).not.toContain(SLUG);
  });

  it("ไม่อยู่ในสไลด์อัปเดตของหน้าแรก", () => {
    expect(updateSlides.map((slide) => slide.slug)).not.toContain(SLUG);
  });

  it("ทะเบียนชี้ไปหน้าทำงานของตัวเอง", () => {
    expect(platformApps.find((app) => app.slug === SLUG)?.href).toBe("/apps/boq-reduction");
  });
});
