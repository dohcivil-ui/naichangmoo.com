import { afterEach, describe, expect, it, vi } from "vitest";
import dataset from "@/data/escalation-k/cabinet-w109-be2532.json";
import { blankDraft, blankPeriod, type EscalationDraft } from "./escalation-k-input";
import { evaluatePeriod, formatMilli, formulaLock, groupLocks } from "./escalation-k-screen";

/**
 * เส้นทางที่ปลดล็อกแล้ว — ทดสอบได้ทางเดียวคือ mock ชุดข้อมูล **เฉพาะในไฟล์เทสต์นี้**
 *
 * ตั้งผู้รับรองของหมวดงานอาคารเป็นชื่อสมมติ ส่วนหมวดอื่นคงเดิม ไม่มีโค้ด production ใดรู้จักทางลัดนี้
 * ธง `verified` ของหลักเกณฑ์ถูกพลิกเฉพาะในบางข้อแล้วคืนทุกครั้งหลังจบ
 */

const { FICTIONAL_CERTIFIER } = vi.hoisted(() => ({ FICTIONAL_CERTIFIER: "วิศวกรสมมติ (มีเฉพาะในเทสต์)" }));

vi.mock("@/data/escalation-k/cabinet-w109-be2532.json", async (importOriginal) => {
  const original = await importOriginal<{ default: typeof import("@/data/escalation-k/cabinet-w109-be2532.json") }>();
  const clone = structuredClone(original.default);
  const building = clone.groups.find((group) => group.id === "building");
  if (!building) throw new Error("ชุดข้อมูลไม่มีหมวดงานอาคาร");
  (building as { reviewedBy: string | null }).reviewedBy = FICTIONAL_CERTIFIER;
  return { default: clone };
});

const baht = (amount: number) => BigInt(Math.round(amount * 100));

/** ดัชนีจริงชุดเดียวกับ `escalation-k.test.ts` — เดือนฐาน ก.ย. 2568 เทียบเดือนส่งมอบ */
const PUBLISHED = {
  I: { base: "277.1", current: "284.7" },
  C: { base: "211.7", current: "214.1" },
  M: { base: "320.5", current: "348.0" },
  S: { base: "262.0", current: "253.1" }
};

function certifiedDraft(): EscalationDraft {
  const draft = blankDraft();
  draft.contract.signedOn = "2025-11-14";
  draft.contract.bidOpenedMonth = "2568-09";
  draft.formulaId = "1";
  draft.periods = [
    { ...blankPeriod("dec"), no: "1", amount: "12,824,000", deliveredOn: "2025-12-18" },
    { ...blankPeriod("jun"), no: "2", amount: "12,824,000", deliveredOn: "2026-06-20" }
  ];
  const base: Record<string, string> = {};
  const current: Record<string, string> = {};
  for (const [variable, reading] of Object.entries(PUBLISHED)) {
    base[variable] = reading.base;
    current[variable] = reading.current;
  }
  draft.indices = { "2568-09": base, "2568-12": { ...current }, "2569-06": { ...current } };
  return draft;
}

const thresholds = dataset.rulebook.thresholds as { id: string; verified: boolean }[];
const setVerified = (ids: string[]) => {
  for (const rule of thresholds) rule.verified = ids.includes(rule.id);
};

afterEach(() => setVerified([]));

describe("หมวดที่รับรองแล้ว แต่หลักเกณฑ์ยังไม่ยืนยัน (ADR 0028)", () => {
  it("ได้ค่า K 1.035 และชื่อผู้รับรอง แต่ไม่มีเงินติดมาเลย", () => {
    const outcome = evaluatePeriod(certifiedDraft(), "dec");
    expect(outcome.kind).toBe("k_only");
    if (outcome.kind !== "k_only") return;
    expect(formatMilli(outcome.kMilli)).toBe("1.035");
    expect(outcome.rule.id).toBe("w109");
    expect(outcome.certifiedBy).toBe(FICTIONAL_CERTIFIER);
    expect(outcome).not.toHaveProperty("settlement");
    expect(outcome).not.toHaveProperty("otherRule");
    expect(JSON.stringify(outcome, (_key, value) => (typeof value === "bigint" ? value.toString() : value))).not.toMatch(/Satang/);
  });

  it("formulaLock ของสูตรในหมวดนี้ไม่ล็อก และบอกชื่อผู้รับรอง", () => {
    expect(formulaLock("1")).toEqual({ locked: false, certifiedBy: FICTIONAL_CERTIFIER });
    const building = groupLocks().find((entry) => entry.group.id === "building");
    expect(building?.lock).toEqual({ locked: false, certifiedBy: FICTIONAL_CERTIFIER });
  });

  it("ยืนยันเฉพาะเกณฑ์ปกติ งวดที่ตกในช่วงมาตรการยังได้ k_only", () => {
    setVerified(["w109"]);
    expect(evaluatePeriod(certifiedDraft(), "dec").kind).toBe("computed");
    expect(evaluatePeriod(certifiedDraft(), "jun").kind).toBe("k_only");
  });
});

describe("หมวดรับรองแล้ว และหลักเกณฑ์ยืนยันแล้ว", () => {
  it("งวดส่งมอบ 18 ธ.ค. 2568 ใช้เกณฑ์ร้อยละ 4 จึงไม่ปรับ", () => {
    setVerified(["w109", "temp2569"]);
    const outcome = evaluatePeriod(certifiedDraft(), "dec");
    expect(outcome.kind).toBe("computed");
    if (outcome.kind !== "computed") return;
    expect(formatMilli(outcome.kMilli)).toBe("1.035");
    expect(outcome.settlement.rule.id).toBe("w109");
    expect(outcome.settlement.action).toBe("none");
    expect(outcome.settlement.deltaSatang).toBe(0n);
    expect(outcome.otherRule?.rule.id).toBe("temp2569");
  });

  it("งวดส่งมอบ 20 มิ.ย. 2569 ใช้เกณฑ์ร้อยละ 2 ได้เงินเพิ่ม 192,360 บาท", () => {
    setVerified(["w109", "temp2569"]);
    const outcome = evaluatePeriod(certifiedDraft(), "jun");
    expect(outcome.kind).toBe("computed");
    if (outcome.kind !== "computed") return;
    expect(outcome.settlement.rule.id).toBe("temp2569");
    expect(outcome.settlement.deltaSatang).toBe(baht(192_360));
    expect(outcome.certifiedBy).toBe(FICTIONAL_CERTIFIER);
  });
});

describe("ตัวล็อกที่ยังต้องทำงานแม้หมวดรับรองแล้ว", () => {
  it("หมวดอื่นที่ไม่ได้ตั้งผู้รับรองยังล็อก", () => {
    const draft = certifiedDraft();
    draft.formulaId = "2.1";
    const outcome = evaluatePeriod(draft, "dec");
    expect(outcome.kind === "locked" && outcome.reason).toBe("group_not_reviewed");
    const others = groupLocks().filter((entry) => entry.group.id !== "building");
    expect(others).toHaveLength(4);
    for (const entry of others) expect(entry.lock.locked).toBe(true);
  });

  it("งวดที่ติ๊กว่าส่งมอบล่าช้าได้ locked พร้อมข้อความตามเอกสาร", () => {
    setVerified(["w109", "temp2569"]);
    const draft = certifiedDraft();
    draft.periods[0]!.lateByContractor = true;
    const outcome = evaluatePeriod(draft, "dec");
    expect(outcome.kind).toBe("locked");
    if (outcome.kind !== "locked") return;
    expect(outcome.reason).toBe("late_delivery_not_supported");
    expect(outcome.detail).toBe(dataset.method.lateWorkRule);
    expect(outcome).not.toHaveProperty("kMilli");
  });

  it("ขาดดัชนีหนึ่งตัวได้ incomplete ที่ระบุตัวแปรและเดือนนั้น", () => {
    const draft = certifiedDraft();
    delete draft.indices["2568-12"]!.M;
    expect(evaluatePeriod(draft, "dec")).toEqual({
      kind: "incomplete",
      missing: [{ kind: "index", variable: "M", month: "2568-12", role: "current" }]
    });
  });

  it("ค่างานหรือวันส่งมอบยังไม่ครบ ได้ incomplete ที่ระบุช่องนั้น", () => {
    const draft = certifiedDraft();
    draft.periods[0]!.amount = "";
    draft.contract.bidOpenedMonth = "2568-";
    const outcome = evaluatePeriod(draft, "dec");
    expect(outcome.kind).toBe("incomplete");
    if (outcome.kind !== "incomplete") return;
    expect(outcome.missing).toContainEqual({ kind: "base_month", field: "bidOpenedMonth" });
    expect(outcome.missing).toContainEqual({ kind: "period_amount" });
  });
});
