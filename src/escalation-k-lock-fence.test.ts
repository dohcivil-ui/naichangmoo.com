import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * รั้วตัวล็อกการรับรองของหน้าจอค่า K (ADR 0028 · แผนหน้าจอค่า K หัวข้อ 5.3)
 *
 * หน้าและคอมโพเนนต์ของแอปนี้ต้องคุยกับแกนคำนวณผ่าน `escalation-k-screen.ts` เท่านั้น ถ้าไฟล์ใดใน
 * สองโฟลเดอร์นี้ import แกนคำนวณหรือชุดข้อมูลตรง ๆ มันจะหยิบฟังก์ชันเลขคณิตไปประกอบค่า K เอง
 * หรืออ่านช่องผู้รับรองแล้วตัดสินเองได้ และถ้าอ่านค่าจากที่อยู่ของหน้าหรือจากตัวแปรสภาพแวดล้อม
 * ก็จะมีทางลัดที่ปลดล็อกได้โดยไม่ต้องแก้ชุดข้อมูล
 *
 * อ่านข้อความทั้งไฟล์รวมคอมเมนต์ โดยตั้งใจ — คำต้องห้ามในคอมเมนต์คือคำเชิญให้คนถัดไปลองทำ
 * และรั้วที่ไม่เจอไฟล์ให้ตรวจต้องแดง ไม่ใช่ผ่าน
 */

const ZONES = ["src/components/escalation-k", "src/app/apps/escalation-k"];

const FORBIDDEN: { name: string; pattern: RegExp }[] = [
  { name: "import แกนคำนวณตรง", pattern: /from\s+["']@\/lib\/escalation-k["']/ },
  { name: "import แกนคำนวณแบบ relative", pattern: /from\s+["'][./]*lib\/escalation-k["']/ },
  { name: "อ้างไฟล์ชุดข้อมูล", pattern: /cabinet-w109/ },
  { name: "อ่านช่องผู้รับรอง", pattern: /reviewedBy/ },
  { name: "อ่านค่าจากที่อยู่ของหน้า", pattern: /searchParams|useSearchParams/ },
  { name: "อ่านตัวแปรสภาพแวดล้อม", pattern: /process\.env/ }
];

function filesUnder(relative: string): string[] {
  const dir = join(process.cwd(), relative);
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) found.push(...filesUnder(join(relative, entry)));
    else if (/\.(ts|tsx)$/.test(entry)) found.push(full);
  }
  return found;
}

export function lockFenceViolations(source: string): string[] {
  return FORBIDDEN.filter((rule) => rule.pattern.test(source)).map((rule) => rule.name);
}

describe("รั้วตัวล็อกการรับรองของหน้าจอค่า K", () => {
  it("ทั้งสองโฟลเดอร์มีไฟล์อยู่จริง — รั้วที่ไม่เจออะไรให้ตรวจคือรั้วที่ไม่กัด", () => {
    for (const zone of ZONES) expect(filesUnder(zone).length, zone).toBeGreaterThan(0);
  });

  it("หน้าและคอมโพเนนต์ของแอปไม่แตะแกนคำนวณ ชุดข้อมูล ช่องผู้รับรอง ที่อยู่ของหน้า หรือตัวแปรสภาพแวดล้อม", () => {
    const offenders: string[] = [];
    for (const zone of ZONES) {
      for (const file of filesUnder(zone)) {
        const relative = file.slice(process.cwd().length + 1).replace(/\\/g, "/");
        for (const name of lockFenceViolations(readFileSync(file, "utf8"))) offenders.push(`${relative} → ${name}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("ตัวตรวจเองต้องยังกัด: ทุกรูปแบบที่วางกับดักไว้ถูกจับ", () => {
    expect(lockFenceViolations('import { computeK } from "@/lib/escalation-k";')).toEqual(["import แกนคำนวณตรง"]);
    expect(lockFenceViolations("import { settlePeriod } from '../../lib/escalation-k';")).toEqual(["import แกนคำนวณแบบ relative"]);
    expect(lockFenceViolations('import data from "@/data/escalation-k/cabinet-w109-be2532.json";')).toEqual(["อ้างไฟล์ชุดข้อมูล"]);
    expect(lockFenceViolations("if (group.reviewedBy) show();")).toEqual(["อ่านช่องผู้รับรอง"]);
    expect(lockFenceViolations("const { reviewed } = await searchParams;")).toEqual(["อ่านค่าจากที่อยู่ของหน้า"]);
    expect(lockFenceViolations("const params = useSearchParams();")).toEqual(["อ่านค่าจากที่อยู่ของหน้า"]);
    expect(lockFenceViolations("if (process.env.UNLOCK_K) show();")).toEqual(["อ่านตัวแปรสภาพแวดล้อม"]);
  });

  it("ไม่หอนใส่ประตูที่ถูกต้อง", () => {
    expect(lockFenceViolations('import { evaluatePeriod } from "@/lib/escalation-k-screen";')).toEqual([]);
    expect(lockFenceViolations('import { blankDraft } from "@/lib/escalation-k-input";')).toEqual([]);
    expect(lockFenceViolations('import { saveEscalationDraft } from "@/lib/escalation-k-storage";')).toEqual([]);
  });
});
