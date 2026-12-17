import { describe, expect, it } from "vitest";
import { blankPeriod, MAX_PERIODS, type EscalationDraft } from "./escalation-k-input";
import {
  ESCALATION_K_SCHEMA_VERSION,
  ESCALATION_K_STORAGE_KEY,
  parseEscalationDraft,
  serialiseEscalationDraft
} from "./escalation-k-storage";

const draft: EscalationDraft = {
  contract: {
    number: "12/2568",
    title: "อาคารเรียน 3 ชั้น",
    employer: "กรมกอไก่",
    contractor: "หจก. ตัวอย่าง",
    value: "25,648,000",
    signedOn: "2025-11-14",
    bidOpenedMonth: "2568-09",
    medianApprovedMonth: "2568-",
    finalDeliveryOn: ""
  },
  formulaId: "1",
  periods: [
    { id: "p1", no: "1", description: "งานฐานราก", amount: "12,824,000", deliveredOn: "2025-12-18", lateByContractor: false },
    { id: "p2", no: "2", description: "งานโครงสร้าง", amount: "ผิด", deliveredOn: "2026-06-20", lateByContractor: true }
  ],
  indices: { "2568-09": { I: "277.1", M: "320.5" }, "2569-06": { I: "284.7", M: "ไม่ใช่เลข" } }
};

const withRaw = (mutate: (value: Record<string, unknown>) => void) => {
  const value = JSON.parse(serialiseEscalationDraft(draft)) as Record<string, unknown>;
  mutate(value);
  return JSON.stringify(value);
};

describe("ที่เก็บงานค่า K", () => {
  it("คีย์และรุ่นตามที่แผนกำหนด", () => {
    expect(ESCALATION_K_STORAGE_KEY).toBe("naichangmoo.escalation-k.v1");
    expect(ESCALATION_K_SCHEMA_VERSION).toBe(1);
  });

  it("เก็บแล้วอ่านกลับได้เท่าเดิม รวมช่องที่ผู้ใช้พิมพ์ผิดหรือยังกรอกไม่ครบ", () => {
    expect(parseEscalationDraft(serialiseEscalationDraft(draft))).toEqual(draft);
  });

  it("JSON เสีย ว่าง หรือรุ่นอื่น คืน null ไม่โยน", () => {
    expect(parseEscalationDraft(null)).toBeNull();
    expect(parseEscalationDraft("")).toBeNull();
    expect(parseEscalationDraft("{ไม่ใช่ json")).toBeNull();
    expect(parseEscalationDraft("[]")).toBeNull();
    expect(parseEscalationDraft(withRaw((value) => (value.schemaVersion = ESCALATION_K_SCHEMA_VERSION + 1)))).toBeNull();
    expect(parseEscalationDraft(withRaw((value) => delete value.schemaVersion))).toBeNull();
  });

  it("งวดเกิน 120 คืน null", () => {
    const many: EscalationDraft = { ...draft, periods: Array.from({ length: MAX_PERIODS + 1 }, (_, index) => blankPeriod(`p${index}`)) };
    expect(parseEscalationDraft(serialiseEscalationDraft(many))).toBeNull();
    const full: EscalationDraft = { ...draft, periods: many.periods.slice(0, MAX_PERIODS) };
    expect(parseEscalationDraft(serialiseEscalationDraft(full))?.periods).toHaveLength(MAX_PERIODS);
  });

  it("งวดที่ไม่มี id ทำให้ทั้งก้อนเป็น null", () => {
    expect(parseEscalationDraft(withRaw((value) => ((value.periods as Record<string, unknown>[])[0]!.id = "")))).toBeNull();
  });

  it("ช่องที่รูปร่างเพี้ยนตกเป็นค่าว่าง และค่าดัชนีที่ไม่ใช่ข้อความถูกทิ้ง", () => {
    const parsed = parseEscalationDraft(
      withRaw((value) => {
        (value.contract as Record<string, unknown>).title = 42;
        (value.periods as Record<string, unknown>[])[0]!.lateByContractor = "ใช่";
        (value.indices as Record<string, Record<string, unknown>>)["2568-09"]!.I = 277.1;
      })
    );
    expect(parsed?.contract.title).toBe("");
    expect(parsed?.periods[0]?.lateByContractor).toBe(false);
    expect(parsed?.indices["2568-09"]).toEqual({ M: "320.5" });
  });

  it("ข้อความที่เก็บมีแต่สิ่งที่ผู้ใช้กรอก ไม่มีคีย์ผลคำนวณ", () => {
    const stored = JSON.parse(serialiseEscalationDraft(draft)) as Record<string, unknown>;
    expect(Object.keys(stored).sort()).toEqual(["contract", "formulaId", "indices", "periods", "schemaVersion"]);
    const text = serialiseEscalationDraft(draft);
    for (const key of ["kMilli", "terms", "settlement", "Satang", "outcome", "step", "certifiedBy"]) {
      expect(text).not.toContain(key);
    }
  });

  it("ของแปลกปลอมที่ติดมากับข้อความที่เก็บ ไม่รอดการอ่านกลับ", () => {
    const parsed = parseEscalationDraft(
      withRaw((value) => {
        value.kMilli = 1035;
        (value.periods as Record<string, unknown>[])[0]!.settlement = { deltaSatang: "1" };
      })
    );
    expect(parsed).not.toHaveProperty("kMilli");
    expect(parsed?.periods[0]).not.toHaveProperty("settlement");
  });
});
