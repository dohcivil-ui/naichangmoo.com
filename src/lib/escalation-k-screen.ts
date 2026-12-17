import { parseBaht } from "@/lib/thai-baht";
import {
  computeK,
  escalationFormulas,
  escalationGroups,
  escalationIndexSource,
  escalationMethod,
  escalationRulebookNotes,
  escalationSource,
  escalationVariables,
  findFormula,
  findGroup,
  formatMilli,
  resolveBaseMonthRule,
  resolveThresholdRule,
  settlePeriod,
  settlementUnderOtherRule,
  type BaseMonthRule,
  type EscalationFormula,
  type EscalationTerm,
  type EscalationVariable,
  type IndexReading,
  type Milli,
  type Settlement,
  type ThresholdRule
} from "@/lib/escalation-k";
import {
  isoToBuddhistDate,
  monthKeyOf,
  parseBuddhistMonth,
  parseIndexValue,
  type ContractDraft,
  type EscalationDraft,
  type PeriodDraft
} from "@/lib/escalation-k-input";

/**
 * ประตูเดียวระหว่างหน้าจอค่า K กับแกนคำนวณ
 *
 * หลักการ: **หน้าจอไม่เคยตัดสินเองว่าหมวดไหนรับรองแล้ว และไม่เคยประกอบค่า K เอง** ทางเดียวที่
 * ตัวเลขผลลัพธ์เกิดได้คือ `computeK()` ตอบ `ok` · คอมโพเนนต์และหน้าของแอปนี้ห้าม import
 * แกนคำนวณหรือชุดข้อมูลตรง ๆ (มีรั้วเทสต์จับ) จึงหยิบ `ratioMilli` / `termMilli` / `settlePeriod`
 * ไปประกอบเลขเองไม่ได้
 *
 * กติกาที่เข้มกว่าแกนคำนวณหนึ่งข้ออยู่ที่นี่: เงินชดเชยแสดงได้เมื่อหลักเกณฑ์ส่วนต่างของงวดนั้น
 * `verified: true` เท่านั้น ถ้ายังไม่ยืนยัน ได้ผล `k_only` (ADR 0028)
 */

export type { BaseMonthRule, EscalationFormula, EscalationVariable, ThresholdRule };

/* ------------------------------------------------------------------ */
/* ของอ่านอย่างเดียวที่หน้าจอใช้                                      */
/* ------------------------------------------------------------------ */

/** หมวดงานแบบที่หน้าจอเห็น — ไม่มีช่องผู้รับรอง สถานะการรับรองต้องถามผ่าน `formulaLock` เท่านั้น */
export type ScreenGroup = { id: string; no: number; name: string };

export const screenGroups: readonly ScreenGroup[] = escalationGroups.map(({ id, no, name }) => ({ id, no, name }));
export const screenFormulas: readonly EscalationFormula[] = escalationFormulas;
export const screenVariables = escalationVariables;

/** ข้อความตามเอกสารที่หน้าจอแสดง ทุกบรรทัดมาจากชุดข้อมูล */
export const screenMethod = {
  claimWindowNote: escalationMethod.claimWindowNote,
  lateWorkRule: escalationMethod.lateWorkRule,
  multiTypeRule: escalationMethod.multiTypeRule,
  indexBaseYearBE: escalationMethod.indexBaseYearBE,
  verified: escalationMethod.provenance.verified,
  provenanceNote: escalationMethod.provenance.note
};
export const screenRulebookNotes = escalationRulebookNotes;
export const screenIndexSource = escalationIndexSource;
export const screenSourceDocument = escalationSource.documentNumber;

export { formatMilli };

/* ------------------------------------------------------------------ */
/* ตัวล็อกการรับรอง                                                   */
/* ------------------------------------------------------------------ */

type LockReason = "formula_has_no_k" | "group_not_reviewed";

export type FormulaLock = { locked: false; certifiedBy: string } | { locked: true; reason: LockReason; detail: string };

/** ชื่อผู้รับรองของหมวด — เรียกได้เฉพาะหลังแกนคำนวณผ่านด่านหมวดแล้ว ใช้แสดงชื่อ ไม่ใช้ตัดสิน */
function certifierOf(formula: EscalationFormula): string {
  const name = findGroup(formula.groupId)?.reviewedBy;
  if (!name) throw new Error(`หมวด ${formula.groupId} ผ่านด่านของแกนคำนวณแต่ไม่มีชื่อผู้รับรอง`);
  return name;
}

/**
 * สถานะล็อกของสูตรหนึ่ง ได้จากคำตอบของ `computeK(formulaId, {})` ไม่อ่านช่องผู้รับรองเอง
 *
 * แกนคำนวณตรวจ "ไม่มีสูตร" และ "หมวดยังไม่รับรอง" ก่อนตรวจดัชนีเสมอ คำตอบที่ผ่านสองด่านนั้น
 * (ขาดดัชนีเพราะส่งไปว่าง) จึงแปลว่าสูตรนี้ไม่ล็อก ป้ายที่ขั้นเลือกสูตรกับคำปฏิเสธที่ขั้นผลลัพธ์
 * จึงมาจากแหล่งเดียวกันเสมอ
 */
export function formulaLock(formulaId: string): FormulaLock {
  const result = computeK(formulaId, {});
  if (!result.ok) {
    if (result.reason === "formula_has_no_k" || result.reason === "group_not_reviewed") {
      return { locked: true, reason: result.reason, detail: result.detail };
    }
    if (result.reason === "formula_not_in_dataset") throw new Error(result.detail);
  }
  const formula = findFormula(formulaId);
  if (!formula) throw new Error(`ไม่มีสูตร ${formulaId} ในชุดข้อมูล`);
  return { locked: false, certifiedBy: certifierOf(formula) };
}

/** สถานะของแต่ละหมวด ถามผ่านสูตรแรกที่มีค่า K ของหมวดนั้น */
export function groupLocks(): { group: ScreenGroup; lock: FormulaLock }[] {
  return screenGroups.map((group) => {
    const first = escalationFormulas.find((formula) => formula.groupId === group.id && !formula.noFormula && formula.terms);
    if (!first) throw new Error(`หมวด ${group.id} ไม่มีสูตรที่มีค่า K`);
    return { group, lock: formulaLock(first.id) };
  });
}

/* ------------------------------------------------------------------ */
/* หลักเกณฑ์ของสัญญาและของงวด                                        */
/* ------------------------------------------------------------------ */

/** ช่องของงานชุดที่หลักเกณฑ์เดือนฐานชี้ไป */
export type BaseMonthField = "bidOpenedMonth" | "medianApprovedMonth";

const BASE_MONTH_FIELD: Record<string, BaseMonthField> = {
  bidOpenedOn: "bidOpenedMonth",
  medianPriceApprovedOn: "medianApprovedMonth"
};

export type ContractRules = {
  /** วันลงนามแบบ พ.ศ. null เมื่อยังไม่กรอกหรือผิด */
  signedOn: string | null;
  baseMonthRule: BaseMonthRule | null;
  baseMonthField: BaseMonthField | null;
  /** คีย์เดือนฐาน null เมื่อยังตัดสินไม่ได้หรือช่องที่หลักเกณฑ์ต้องการยังไม่ครบ */
  baseMonth: string | null;
};

/** เดือนฐานตัดสินที่วันลงนามสัญญา ไม่ใช่วันส่งมอบ */
export function resolveContractRules(contract: ContractDraft): ContractRules {
  const signedOn = isoToBuddhistDate(contract.signedOn);
  if (signedOn === null) return { signedOn: null, baseMonthRule: null, baseMonthField: null, baseMonth: null };
  const rule = resolveBaseMonthRule(signedOn);
  const field = BASE_MONTH_FIELD[rule.field];
  if (!field) throw new Error(`หลักเกณฑ์เดือนฐาน ${rule.id} ชี้ช่อง ${rule.field} ที่หน้าจอไม่รู้จัก`);
  return { signedOn, baseMonthRule: rule, baseMonthField: field, baseMonth: parseBuddhistMonth(contract[field]) };
}

/** หลักเกณฑ์ส่วนต่างของงวด ตัดสินที่วันส่งมอบงวด null เมื่อยังไม่มีวันส่งมอบที่ถูกต้อง */
export function periodThreshold(period: PeriodDraft): ThresholdRule | null {
  const deliveredOn = isoToBuddhistDate(period.deliveredOn);
  return deliveredOn === null ? null : resolveThresholdRule(deliveredOn);
}

/** ร้อยละของเกณฑ์ส่วนต่าง สำหรับแสดงผล (40 → "4") */
export function thresholdPercent(rule: ThresholdRule): string {
  return String(rule.thresholdMilli / 10);
}

/** วันส่งมอบอยู่ก่อนวันลงนาม — แจ้งเตือนเฉย ๆ ไม่ขวาง */
export function deliveredBeforeSigning(contract: ContractDraft, period: PeriodDraft): boolean {
  const signedOn = isoToBuddhistDate(contract.signedOn);
  const deliveredOn = isoToBuddhistDate(period.deliveredOn);
  return signedOn !== null && deliveredOn !== null && deliveredOn < signedOn;
}

/** ผลรวมค่างานของงวดที่อ่านได้ เทียบวงเงินสัญญา — แจ้งเฉย ๆ ไม่ขวาง */
export function periodAmountSummary(draft: EscalationDraft): {
  totalSatang: bigint;
  unreadable: number;
  contractSatang: bigint | null;
  comparison: "below" | "equal" | "above" | null;
} {
  let totalSatang = 0n;
  let unreadable = 0;
  for (const period of draft.periods) {
    const parsed = parseBaht(period.amount);
    if (parsed.ok && parsed.satang > 0n) totalSatang += parsed.satang;
    else unreadable += 1;
  }
  const contract = parseBaht(draft.contract.value);
  const contractSatang = contract.ok && contract.satang > 0n ? contract.satang : null;
  const comparison =
    contractSatang === null ? null : totalSatang < contractSatang ? "below" : totalSatang === contractSatang ? "equal" : "above";
  return { totalSatang, unreadable, contractSatang, comparison };
}

/* ------------------------------------------------------------------ */
/* ตัวแปรและเดือนที่ต้องกรอกดัชนี                                     */
/* ------------------------------------------------------------------ */

/** ตัวแปรที่สูตรใช้ เรียงตามที่เอกสารเขียน สูตรที่ไม่มีค่า K ได้รายการว่าง */
export function requiredVariables(formulaId: string): EscalationVariable[] {
  const formula = findFormula(formulaId);
  if (!formula || formula.noFormula || !formula.terms) return [];
  return Object.keys(formula.terms) as EscalationVariable[];
}

export type IndexColumn = { month: string; isBase: boolean; periodIds: string[] };

/**
 * คอลัมน์ของตารางดัชนี: เดือนฐาน แล้วเดือนส่งมอบที่ไม่ซ้ำกันเรียงตามเวลา
 *
 * งวดที่ส่งมอบเดือนเดียวกันใช้คอลัมน์เดียว ถ้าเดือนส่งมอบตรงกับเดือนฐาน ก็ใช้คอลัมน์เดียวกันด้วย
 * เพราะค่าดัชนีของเดือนหนึ่งมีค่าเดียว
 */
export function requiredMonths(draft: EscalationDraft): IndexColumn[] {
  const { baseMonth } = resolveContractRules(draft.contract);
  const byMonth = new Map<string, IndexColumn>();
  if (baseMonth !== null) byMonth.set(baseMonth, { month: baseMonth, isBase: true, periodIds: [] });
  for (const period of draft.periods) {
    const deliveredOn = isoToBuddhistDate(period.deliveredOn);
    if (deliveredOn === null) continue;
    const month = monthKeyOf(deliveredOn);
    const column = byMonth.get(month) ?? { month, isBase: false, periodIds: [] };
    column.periodIds.push(period.id);
    byMonth.set(month, column);
  }
  return [...byMonth.values()].sort((a, b) => (a.isBase === b.isBase ? a.month.localeCompare(b.month) : a.isBase ? -1 : 1));
}

/** ตัวสูตรสำหรับแสดง เช่น `K = 0.25 + 0.15 It/Io + 0.10 Ct/Co` · สูตรที่ไม่มีค่า K ได้ null */
export function formulaText(formulaId: string): string | null {
  const formula = findFormula(formulaId);
  if (!formula || formula.noFormula || formula.base === undefined || !formula.terms) return null;
  const parts = [formula.base.toFixed(2)];
  for (const [variable, coefficient] of Object.entries(formula.terms)) {
    parts.push(`${coefficient.toFixed(2)} ${variable}t/${variable}o`);
  }
  return `K = ${parts.join(" + ")}`;
}

/* ------------------------------------------------------------------ */
/* ผลของงวด                                                           */
/* ------------------------------------------------------------------ */

export type MissingItem =
  | { kind: "formula" }
  | { kind: "contract_signed_on" }
  | { kind: "base_month"; field: BaseMonthField }
  | { kind: "period" }
  | { kind: "period_amount" }
  | { kind: "period_delivered_on" }
  | { kind: "index"; variable: EscalationVariable; month: string; role: "base" | "current" };

export type PeriodOutcome =
  | { kind: "incomplete"; missing: MissingItem[] }
  | { kind: "locked"; reason: LockReason | "late_delivery_not_supported"; detail: string }
  | { kind: "k_only"; terms: EscalationTerm[]; kMilli: Milli; rule: ThresholdRule; certifiedBy: string }
  | {
      kind: "computed";
      terms: EscalationTerm[];
      kMilli: Milli;
      settlement: Settlement;
      otherRule: { rule: ThresholdRule; deltaSatang: bigint } | null;
      certifiedBy: string;
    };

/** ขั้นของหน้าจอที่ต้องกลับไปกรอกสิ่งที่ขาด */
export function missingStep(item: MissingItem): 1 | 2 | 3 | 4 {
  switch (item.kind) {
    case "formula":
      return 2;
    case "contract_signed_on":
    case "base_month":
      return 1;
    case "period":
    case "period_amount":
    case "period_delivered_on":
      return 3;
    case "index":
      return 4;
  }
}

type Readings = Partial<Record<EscalationVariable, IndexReading>>;

/** ดัชนีเท่าที่อ่านได้ของคู่เดือนหนึ่ง พร้อมรายการที่ยังขาด */
function collectReadings(
  draft: EscalationDraft,
  variables: EscalationVariable[],
  baseMonth: string | null,
  currentMonth: string | null
): { readings: Readings; missing: MissingItem[] } {
  const readings: Readings = {};
  const missing: MissingItem[] = [];
  for (const variable of variables) {
    const base = baseMonth === null ? null : parseIndexValue(draft.indices[baseMonth]?.[variable] ?? "");
    const current = currentMonth === null ? null : parseIndexValue(draft.indices[currentMonth]?.[variable] ?? "");
    if (baseMonth !== null && base !== null && !base.ok) missing.push({ kind: "index", variable, month: baseMonth, role: "base" });
    if (currentMonth !== null && current !== null && !current.ok) missing.push({ kind: "index", variable, month: currentMonth, role: "current" });
    if (base?.ok && current?.ok) readings[variable] = { base: base.value, current: current.value };
  }
  return { readings, missing };
}

/**
 * ผลของงวดหนึ่ง ลำดับการตัดสินคือข้อกำหนด (มีเทสต์จับ)
 *
 *   1. ยังไม่เลือกสูตร → `incomplete`
 *   2. ถามแกนคำนวณด้วยดัชนีเท่าที่กรอกแล้ว **ก่อนตรวจความครบ** — ไม่มีสูตร K หรือหมวดยังไม่รับรอง
 *      → `locked` ด้วยข้อความของแกนคำนวณคำต่อคำ ผู้ใช้จึงรู้ตั้งแต่เลือกสูตร ไม่ต้องกรอกครบแล้วค่อยโดนปฏิเสธ
 *   3. งวดที่ติ๊กว่าส่งมอบล่าช้าโดยความผิดผู้รับจ้าง → `locked` พร้อมข้อความตามเอกสาร
 *   4. ข้อมูลยังไม่ครบ → `incomplete` ระบุว่าขาดอะไร
 *   5. คิดเงินแล้วดูหลักเกณฑ์ที่ใช้ — ยังไม่ยืนยัน → `k_only` · ยืนยันแล้ว → `computed`
 */
export function evaluatePeriod(draft: EscalationDraft, periodId: string): PeriodOutcome {
  const formulaId = draft.formulaId;
  if (formulaId === "" || !findFormula(formulaId)) return { kind: "incomplete", missing: [{ kind: "formula" }] };

  const variables = requiredVariables(formulaId);
  const contract = resolveContractRules(draft.contract);
  const period = draft.periods.find((one) => one.id === periodId);
  const deliveredOn = period ? isoToBuddhistDate(period.deliveredOn) : null;
  const currentMonth = deliveredOn === null ? null : monthKeyOf(deliveredOn);

  const partial = collectReadings(draft, variables, contract.baseMonth, currentMonth);
  const first = computeK(formulaId, partial.readings);
  if (!first.ok && (first.reason === "formula_has_no_k" || first.reason === "group_not_reviewed")) {
    return { kind: "locked", reason: first.reason, detail: first.detail };
  }

  if (!period) return { kind: "incomplete", missing: [{ kind: "period" }] };
  if (period.lateByContractor) {
    return { kind: "locked", reason: "late_delivery_not_supported", detail: escalationMethod.lateWorkRule };
  }

  const missing: MissingItem[] = [];
  if (contract.signedOn === null) missing.push({ kind: "contract_signed_on" });
  else if (contract.baseMonth === null && contract.baseMonthField !== null) missing.push({ kind: "base_month", field: contract.baseMonthField });
  const amount = parseBaht(period.amount);
  const amountSatang = amount.ok && amount.satang > 0n ? amount.satang : null;
  if (amountSatang === null) missing.push({ kind: "period_amount" });
  if (deliveredOn === null) missing.push({ kind: "period_delivered_on" });
  missing.push(...partial.missing);
  if (missing.length > 0 || amountSatang === null || deliveredOn === null) return { kind: "incomplete", missing };

  const result = computeK(formulaId, partial.readings);
  if (!result.ok) {
    // ถึงตรงนี้ด่านหมวดผ่านแล้ว ที่เหลือคือดัชนีที่แกนคำนวณยังไม่รับ ไม่ใช่ตัวล็อก
    return { kind: "incomplete", missing: variables.map((variable) => ({ kind: "index", variable, month: currentMonth ?? "", role: "current" })) };
  }

  const certifiedBy = certifierOf(result.formula);
  const settlement = settlePeriod(result.kMilli, amountSatang, deliveredOn);
  if (!settlement.rule.verified) {
    return { kind: "k_only", terms: result.terms, kMilli: result.kMilli, rule: settlement.rule, certifiedBy };
  }
  return {
    kind: "computed",
    terms: result.terms,
    kMilli: result.kMilli,
    settlement,
    otherRule: settlementUnderOtherRule(result.kMilli, amountSatang, deliveredOn),
    certifiedBy
  };
}
