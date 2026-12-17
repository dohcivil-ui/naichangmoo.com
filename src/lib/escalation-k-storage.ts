import { MAX_PERIODS, type ContractDraft, type EscalationDraft, type PeriodDraft } from "./escalation-k-input";

/**
 * เก็บงานค่า K ที่ทำค้างไว้ในเบราว์เซอร์ — แบบแผนเดียวกับ `w651-storage.ts`
 *
 * งานอยู่ในเบราว์เซอร์ของเครื่องนี้อย่างเดียว ไม่ส่งขึ้นเซิร์ฟเวอร์ ข้อมูลสัญญาจึงไม่ออกจากเครื่อง
 *
 * เก็บ **เฉพาะสิ่งที่ผู้ใช้กรอก เป็นสตริงตามที่พิมพ์** ไม่เก็บผลคำนวณเด็ดขาด ผลเก่าจึงค้างอยู่หลัง
 * การถอนการรับรองหมวดไม่ได้ ทุกครั้งที่เปิดหน้า ผลคำนวณเกิดใหม่จากชุดข้อมูลฉบับปัจจุบัน
 * ขั้นที่เปิดอยู่ก็ไม่เก็บ เปิดใหม่เริ่มที่ขั้นแรกเสมอ
 *
 * อ่านไม่ผ่านให้คืน null แล้วเริ่มใหม่ ห้ามโยนจนหน้าขาว
 */

export const ESCALATION_K_STORAGE_KEY = "naichangmoo.escalation-k.v1";
export const ESCALATION_K_SCHEMA_VERSION = 1;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const str = (value: unknown): string => (typeof value === "string" ? value : "");

const CONTRACT_FIELDS = [
  "number",
  "title",
  "employer",
  "contractor",
  "value",
  "signedOn",
  "bidOpenedMonth",
  "medianApprovedMonth",
  "finalDeliveryOn"
] as const satisfies readonly (keyof ContractDraft)[];

export function serialiseEscalationDraft(draft: EscalationDraft): string {
  const contract = Object.fromEntries(CONTRACT_FIELDS.map((field) => [field, draft.contract[field]]));
  return JSON.stringify({
    schemaVersion: ESCALATION_K_SCHEMA_VERSION,
    contract,
    formulaId: draft.formulaId,
    periods: draft.periods.map((period) => ({
      id: period.id,
      no: period.no,
      description: period.description,
      amount: period.amount,
      deliveredOn: period.deliveredOn,
      lateByContractor: period.lateByContractor
    })),
    indices: draft.indices
  });
}

/**
 * อ่านกลับ คืน null เมื่อ JSON เสีย รุ่นไม่ตรง หรืองวดเกินเพดาน
 *
 * งวดที่ไม่มี id ทำให้ทั้งก้อนเป็น null เพราะตารางดัชนีอ้างถึงงวดด้วย id · ช่องข้อความที่รูปร่างเพี้ยน
 * ตกไปเป็นค่าว่าง และค่าดัชนีที่ไม่ใช่ข้อความถูกทิ้ง
 */
export function parseEscalationDraft(raw: string | null): EscalationDraft | null {
  if (!raw) return null;

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isRecord(value) || value.schemaVersion !== ESCALATION_K_SCHEMA_VERSION) return null;
  if (!Array.isArray(value.periods) || value.periods.length > MAX_PERIODS) return null;

  const periods: PeriodDraft[] = [];
  for (const entry of value.periods) {
    if (!isRecord(entry)) return null;
    const id = str(entry.id);
    if (id === "") return null;
    periods.push({
      id,
      no: str(entry.no),
      description: str(entry.description),
      amount: str(entry.amount),
      deliveredOn: str(entry.deliveredOn),
      lateByContractor: typeof entry.lateByContractor === "boolean" ? entry.lateByContractor : false
    });
  }

  const rawContract = isRecord(value.contract) ? value.contract : {};
  const contract = Object.fromEntries(CONTRACT_FIELDS.map((field) => [field, str(rawContract[field])])) as ContractDraft;

  const indices: EscalationDraft["indices"] = {};
  if (isRecord(value.indices)) {
    for (const [month, byVariable] of Object.entries(value.indices)) {
      if (!isRecord(byVariable)) continue;
      const kept: Record<string, string> = {};
      for (const [variable, reading] of Object.entries(byVariable)) {
        if (typeof reading === "string") kept[variable] = reading;
      }
      indices[month] = kept;
    }
  }

  return { contract, formulaId: str(value.formulaId), periods, indices };
}

const STORE_CHANGED = "naichangmoo:escalation-k-store";
const SERVER_RAW = "";
let lastSaveFailed = false;

/**
 * เขียนลงเบราว์เซอร์ คืน false เมื่อเขียนไม่ได้ (หน้าต่างส่วนตัว ปิดการเก็บข้อมูลเว็บ พื้นที่เต็ม)
 * ห้ามกลืนเงียบ เพราะผู้ใช้จะเข้าใจว่างานถูกเก็บแล้ว
 */
export function saveEscalationDraft(draft: EscalationDraft): boolean {
  if (typeof window === "undefined") return false;
  let ok = false;
  try {
    window.localStorage.setItem(ESCALATION_K_STORAGE_KEY, serialiseEscalationDraft(draft));
    ok = true;
  } catch {
    ok = false;
  }
  if (lastSaveFailed === ok) {
    lastSaveFailed = !ok;
    window.dispatchEvent(new Event(STORE_CHANGED));
  }
  return ok;
}

export function subscribeEscalationStore(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(STORE_CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(STORE_CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function getEscalationRaw(): string {
  if (typeof window === "undefined") return SERVER_RAW;
  try {
    return window.localStorage.getItem(ESCALATION_K_STORAGE_KEY) ?? SERVER_RAW;
  } catch {
    return SERVER_RAW;
  }
}

/** สแนปช็อตฝั่งเซิร์ฟเวอร์คงที่เสมอ เพื่อให้การ hydrate ตรงกันแล้วค่อยสลับเป็นของจริง */
export const getEscalationServerRaw = (): string => SERVER_RAW;

/** true เมื่อการเขียนครั้งล่าสุดล้มเหลว ใช้บอกผู้ใช้ว่างานที่ทำอยู่จะหาย */
export const getEscalationSaveFailed = (): boolean => lastSaveFailed;

/** ล้างงานที่เก็บไว้ในเบราว์เซอร์นี้ */
export function clearEscalationDraft(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(ESCALATION_K_STORAGE_KEY);
  } catch {
    // ลบไม่ได้ก็ไม่เป็นไร รอบหน้าที่อ่านไม่ผ่านจะถูกทิ้งเองอยู่แล้ว
  }
}
