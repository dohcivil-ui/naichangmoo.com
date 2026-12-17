import { describe, expect, it } from "vitest";
import { blankDraft, blankPeriod, type EscalationDraft } from "./escalation-k-input";
import {
  evaluatePeriod,
  formulaLock,
  formulaText,
  groupLocks,
  periodThreshold,
  requiredMonths,
  requiredVariables,
  resolveContractRules,
  screenFormulas,
  screenGroups,
  type EscalationVariable
} from "./escalation-k-screen";

/**
 * ชุดข้อมูลจริง — วันนี้ยังไม่มีหมวดใดรับรอง เทสต์นี้ตรึงว่าหน้าจอไม่มีทางได้ตัวเลขผลลัพธ์
 * เส้นทางที่ปลดล็อกแล้วอยู่ใน `escalation-k-screen.certified.test.ts` ซึ่ง mock ชุดข้อมูลเฉพาะในเทสต์
 */

const ALL_VARIABLES: EscalationVariable[] = ["I", "C", "M", "S", "G", "A", "E", "F", "AC", "PVC", "PE", "GIP", "W"];

/** งานชุดที่กรอกครบทุกช่องและดัชนีถูกต้องทุกตัว — ถ้าหมวดรับรองแล้วจะได้ตัวเลขแน่นอน */
function completeDraft(formulaId: string): EscalationDraft {
  const draft = blankDraft();
  draft.contract.signedOn = "2025-11-14";
  draft.contract.bidOpenedMonth = "2568-09";
  draft.contract.value = "12,824,000";
  draft.formulaId = formulaId;
  draft.periods = [{ ...blankPeriod("p1"), no: "1", amount: "12,824,000", deliveredOn: "2026-06-20" }];
  draft.indices = {
    "2568-09": Object.fromEntries(ALL_VARIABLES.map((variable) => [variable, "100.0"])),
    "2569-06": Object.fromEntries(ALL_VARIABLES.map((variable) => [variable, "110.0"]))
  };
  return draft;
}

const formulasWithK = screenFormulas.filter((formula) => !formula.noFormula && formula.terms);

describe("ตัวล็อกการรับรองบนชุดข้อมูลจริง", () => {
  it("ชุดข้อมูลมี 34 สูตรที่มีค่า K", () => {
    expect(formulasWithK).toHaveLength(34);
  });

  it("ทั้ง 34 สูตรที่กรอกครบและถูกต้อง ได้ locked เพราะหมวดยังไม่รับรอง และไม่มีตัวเลขผลลัพธ์ติดมา", () => {
    for (const formula of formulasWithK) {
      const outcome = evaluatePeriod(completeDraft(formula.id), "p1");
      expect(outcome.kind, formula.id).toBe("locked");
      if (outcome.kind !== "locked") continue;
      expect(outcome.reason, formula.id).toBe("group_not_reviewed");
      expect(outcome).not.toHaveProperty("kMilli");
      expect(outcome).not.toHaveProperty("terms");
      expect(outcome).not.toHaveProperty("settlement");
    }
  });

  it("รายการ 4.7 ไม่มีสูตร K และข้อความบอกกฎของซีเมนต์", () => {
    const outcome = evaluatePeriod(completeDraft("4.7"), "p1");
    expect(outcome.kind).toBe("locked");
    if (outcome.kind !== "locked") return;
    expect(outcome.reason).toBe("formula_has_no_k");
    expect(outcome.detail).toContain("ซีเมนต์");
    expect(formulaText("4.7")).toBeNull();
    expect(requiredVariables("4.7")).toEqual([]);
  });

  it("ยังไม่กรอกอะไรนอกจากสูตร ก็ได้ locked ไม่ใช่ incomplete — ตรวจล็อกก่อนตรวจความครบ", () => {
    const draft = blankDraft();
    draft.formulaId = "1";
    expect(evaluatePeriod(draft, "ไม่มีงวดนี้").kind).toBe("locked");

    const noIndices = completeDraft("1");
    noIndices.indices = {};
    expect(evaluatePeriod(noIndices, "p1").kind).toBe("locked");
  });

  it("ยังไม่เลือกสูตร หรือสูตรไม่มีในชุดข้อมูล ได้ incomplete ที่ขาดสูตร", () => {
    expect(evaluatePeriod(blankDraft(), "p1")).toEqual({ kind: "incomplete", missing: [{ kind: "formula" }] });
    const unknown = completeDraft("99.9");
    expect(evaluatePeriod(unknown, "p1")).toEqual({ kind: "incomplete", missing: [{ kind: "formula" }] });
  });

  it("งวดที่ติ๊กว่าล่าช้าในหมวดที่ยังไม่รับรอง ได้เหตุของหมวดก่อน", () => {
    const draft = completeDraft("1");
    draft.periods[0]!.lateByContractor = true;
    const outcome = evaluatePeriod(draft, "p1");
    expect(outcome.kind === "locked" && outcome.reason).toBe("group_not_reviewed");
  });

  it("formulaLock ตรงกับ evaluatePeriod ทุกรายการ ทั้งเหตุและข้อความ", () => {
    for (const formula of screenFormulas) {
      const lock = formulaLock(formula.id);
      const outcome = evaluatePeriod(completeDraft(formula.id), "p1");
      expect(lock.locked, formula.id).toBe(true);
      if (!lock.locked || outcome.kind !== "locked") throw new Error(`${formula.id} ไม่ล็อก`);
      expect(lock.reason).toBe(outcome.reason);
      expect(lock.detail).toBe(outcome.detail);
    }
  });

  it("ทุกหมวดขึ้นว่ายังไม่มีผู้รับรอง", () => {
    const locks = groupLocks();
    expect(locks.map((entry) => entry.group.id)).toEqual(screenGroups.map((group) => group.id));
    expect(locks).toHaveLength(5);
    for (const entry of locks) {
      expect(entry.lock.locked && entry.lock.reason).toBe("group_not_reviewed");
    }
  });

  it("หมวดที่หน้าจอเห็นไม่มีช่องผู้รับรอง", () => {
    for (const group of screenGroups) expect(Object.keys(group).sort()).toEqual(["id", "name", "no"]);
  });
});

describe("หลักเกณฑ์ของสัญญาและงวด", () => {
  it("วันลงนาม 14 พ.ย. 2568 ใช้เดือนเปิดซองเป็นเดือนฐาน", () => {
    const draft = completeDraft("1");
    draft.contract.medianApprovedMonth = "2568-08";
    const rules = resolveContractRules(draft.contract);
    expect(rules.signedOn).toBe("2568-11-14");
    expect(rules.baseMonthRule?.id).toBe("w109");
    expect(rules.baseMonthField).toBe("bidOpenedMonth");
    expect(rules.baseMonth).toBe("2568-09");
  });

  it("วันลงนามในช่วงมาตรการปี 2569 ใช้เดือนที่เห็นชอบราคากลาง", () => {
    const draft = completeDraft("1");
    draft.contract.signedOn = "2026-03-15";
    draft.contract.medianApprovedMonth = "2569-01";
    const rules = resolveContractRules(draft.contract);
    expect(rules.signedOn).toBe("2569-03-15");
    expect(rules.baseMonthRule?.id).toBe("temp2569");
    expect(rules.baseMonthField).toBe("medianApprovedMonth");
    expect(rules.baseMonth).toBe("2569-01");
  });

  it("ยังไม่มีวันลงนาม ตัดสินเดือนฐานไม่ได้", () => {
    expect(resolveContractRules(blankDraft().contract)).toEqual({ signedOn: null, baseMonthRule: null, baseMonthField: null, baseMonth: null });
  });

  it("เกณฑ์ส่วนต่างของงวดตัดสินที่วันส่งมอบงวด ผ่านการแปลง ค.ศ. เป็น พ.ศ.", () => {
    expect(periodThreshold({ ...blankPeriod("a"), deliveredOn: "2025-12-18" })?.id).toBe("w109");
    expect(periodThreshold({ ...blankPeriod("b"), deliveredOn: "2026-06-20" })?.id).toBe("temp2569");
    expect(periodThreshold(blankPeriod("c"))).toBeNull();
  });

  it("งวดที่ส่งมอบเดือนเดียวกันใช้คอลัมน์ดัชนีเดียว และเดือนฐานมาก่อน", () => {
    const draft = completeDraft("1");
    draft.periods = [
      { ...blankPeriod("p1"), deliveredOn: "2026-06-20" },
      { ...blankPeriod("p2"), deliveredOn: "2025-12-18" },
      { ...blankPeriod("p3"), deliveredOn: "2026-06-02" },
      blankPeriod("p4")
    ];
    expect(requiredMonths(draft)).toEqual([
      { month: "2568-09", isBase: true, periodIds: [] },
      { month: "2568-12", isBase: false, periodIds: ["p2"] },
      { month: "2569-06", isBase: false, periodIds: ["p1", "p3"] }
    ]);
  });

  it("ตัวสูตรประกอบจากค่าคงที่และพจน์ตามเอกสาร", () => {
    expect(formulaText("1")).toBe("K = 0.25 + 0.15 It/Io + 0.10 Ct/Co + 0.40 Mt/Mo + 0.10 St/So");
    expect(requiredVariables("1")).toEqual(["I", "C", "M", "S"]);
  });
});
