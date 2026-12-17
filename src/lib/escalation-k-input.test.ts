import { describe, expect, it } from "vitest";
import {
  blankDraft,
  formatMonthKey,
  isoToBuddhistDate,
  joinMonthKey,
  MAX_PERIODS,
  monthKeyOf,
  parseBuddhistMonth,
  parseIndexValue,
  splitMonthKey
} from "./escalation-k-input";

describe("แปลงวันที่จากช่องกรอกเป็นรูปที่แกนคำนวณต้องการ", () => {
  it("ISO ค.ศ. กลายเป็น พ.ศ. รูปเดียวกัน", () => {
    expect(isoToBuddhistDate("2025-11-14")).toBe("2568-11-14");
    expect(isoToBuddhistDate("2026-06-20")).toBe("2569-06-20");
    expect(isoToBuddhistDate("2024-02-29")).toBe("2567-02-29");
  });

  it("ปี พ.ศ. นอกช่วง 2500–2699 ถูกปฏิเสธ — ช่องที่ได้ปี ค.ศ. ซ้อนมาจะไม่หลุดเข้าแกนเงียบ ๆ", () => {
    expect(isoToBuddhistDate("1956-12-31")).toBeNull();
    expect(isoToBuddhistDate("1957-01-01")).toBe("2500-01-01");
    expect(isoToBuddhistDate("2156-12-31")).toBe("2699-12-31");
    expect(isoToBuddhistDate("2157-01-01")).toBeNull();
    // ผู้ใช้พิมพ์ พ.ศ. ลงช่องที่ควรเป็น ค.ศ. ได้ปี 3111 ต้องไม่ผ่าน
    expect(isoToBuddhistDate("2568-11-14")).toBeNull();
  });

  it("ไม่ใช่วันจริงหรือรูปไม่ตรง คืน null", () => {
    expect(isoToBuddhistDate("")).toBeNull();
    expect(isoToBuddhistDate("2025-02-29")).toBeNull();
    expect(isoToBuddhistDate("2025-13-01")).toBeNull();
    expect(isoToBuddhistDate("14/11/2568")).toBeNull();
  });

  it("คีย์เดือนตัดจากวันที่ พ.ศ.", () => {
    expect(monthKeyOf("2568-11-14")).toBe("2568-11");
  });
});

describe("เดือนจากช่องเลือกเดือนกับช่องปี", () => {
  it("รับเฉพาะคีย์ที่ครบและอยู่ในช่วงปี", () => {
    expect(parseBuddhistMonth("2568-09")).toBe("2568-09");
    expect(parseBuddhistMonth("2568-")).toBeNull();
    expect(parseBuddhistMonth("-09")).toBeNull();
    expect(parseBuddhistMonth("2568-13")).toBeNull();
    expect(parseBuddhistMonth("2025-09")).toBeNull();
  });

  it("แสดงเป็นชื่อเดือนไทยเต็มกับปี พ.ศ.", () => {
    expect(formatMonthKey("2568-09")).toBe("กันยายน 2568");
    expect(formatMonthKey("2569-12")).toBe("ธันวาคม 2569");
    expect(formatMonthKey("2568-")).toBe("2568-");
  });

  it("แยกและประกอบสองช่องกลับได้ค่าเดิม รวมตอนที่กรอกยังไม่ครบ", () => {
    expect(splitMonthKey("2568-09")).toEqual({ year: "2568", month: "09" });
    expect(splitMonthKey("")).toEqual({ year: "", month: "" });
    expect(joinMonthKey("2568", "")).toBe("2568-");
    expect(joinMonthKey("", "")).toBe("");
    expect(splitMonthKey(joinMonthKey("", "09"))).toEqual({ year: "", month: "09" });
  });
});

describe("ค่าดัชนีที่กรอกมือ", () => {
  it("รับตัวเลขบวกทศนิยมไม่เกินสามตำแหน่ง", () => {
    expect(parseIndexValue("284.7")).toEqual({ ok: true, value: 284.7 });
    expect(parseIndexValue(" 320.125 ")).toEqual({ ok: true, value: 320.125 });
    expect(parseIndexValue("100000")).toEqual({ ok: true, value: 100000 });
  });

  it("ว่าง", () => {
    expect(parseIndexValue("")).toEqual({ ok: false, reason: "empty" });
    expect(parseIndexValue("   ")).toEqual({ ok: false, reason: "empty" });
  });

  it("ไม่ใช่ตัวเลข", () => {
    expect(parseIndexValue("abc")).toEqual({ ok: false, reason: "not_a_number" });
    expect(parseIndexValue(".")).toEqual({ ok: false, reason: "not_a_number" });
    expect(parseIndexValue("1,234.5")).toEqual({ ok: false, reason: "not_a_number" });
  });

  it("ศูนย์และติดลบ", () => {
    expect(parseIndexValue("0")).toEqual({ ok: false, reason: "not_positive" });
    expect(parseIndexValue("0.000")).toEqual({ ok: false, reason: "not_positive" });
    expect(parseIndexValue("-5")).toEqual({ ok: false, reason: "not_positive" });
  });

  it("ทศนิยมสี่ตำแหน่ง — แกนคำนวณจะปัดให้เงียบ ๆ จึงต้องปฏิเสธที่นี่", () => {
    expect(parseIndexValue("284.7001")).toEqual({ ok: false, reason: "too_many_decimals" });
  });

  it("ใหญ่เกิน", () => {
    expect(parseIndexValue("100000.001")).toEqual({ ok: false, reason: "too_large" });
  });
});

describe("งานชุดเปล่า", () => {
  it("ไม่มีสูตร ไม่มีงวด ไม่มีดัชนี และเพดานงวดคือ 120", () => {
    const draft = blankDraft();
    expect(draft.formulaId).toBe("");
    expect(draft.periods).toEqual([]);
    expect(draft.indices).toEqual({});
    expect(MAX_PERIODS).toBe(120);
  });
});
