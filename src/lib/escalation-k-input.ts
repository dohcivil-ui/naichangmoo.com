import { THAI_MONTH_FULL } from "@/lib/thai-date";

/**
 * ชั้นรับค่าของหน้าจอค่า K — ทุกช่องเก็บเป็นข้อความตามที่ผู้ใช้พิมพ์ แล้วแปลงที่นี่ที่เดียว
 *
 * เหตุที่ไม่แปลงในคอมโพเนนต์: แกนคำนวณรับวันที่เป็น พ.ศ. รูป `2569-06-20` แต่ช่องวันที่ของกลาง
 * (`ThaiDateField`) ส่งออกเป็น ISO ค.ศ. ถ้าส่งปี ค.ศ. เข้าแกน มันจะเทียบกับช่วงบังคับใช้ของ
 * หลักเกณฑ์ไม่เข้าแล้วถอยไปใช้เกณฑ์ตั้งต้นอย่างเงียบ ๆ ไม่มีอะไรแดง การแปลงจึงต้องมีจุดเดียว
 * และจุดนั้นต้องมีเทสต์
 */

/** งวดสูงสุดที่รับต่อหนึ่งงานชุด */
export const MAX_PERIODS = 120;

/** ช่วงปี พ.ศ. ที่รับ — ช่วงเดียวกับที่ผู้ช่วยของแอปนี้รับ นอกช่วงนี้แทบแน่ใจว่าพิมพ์เป็น ค.ศ. */
export const MIN_BUDDHIST_YEAR = 2500;
export const MAX_BUDDHIST_YEAR = 2699;

/** ดัชนีที่ สนค. เผยแพร่มีทศนิยมตำแหน่งเดียว เกินสามตำแหน่งแกนคำนวณจะปัดให้เงียบ ๆ จึงกันไว้ที่นี่ */
export const INDEX_MAX_DECIMALS = 3;
export const INDEX_MAX_VALUE = 100_000;

export type PeriodDraft = {
  id: string;
  no: string;
  description: string;
  /** ค่างานตามสัญญาของงวด (บาท) ตามที่พิมพ์ */
  amount: string;
  /** วันส่งมอบงวด ISO ค.ศ. ตามที่ `ThaiDateField` ส่งมา */
  deliveredOn: string;
  /** ส่งมอบหลังพ้นอายุสัญญาโดยความผิดผู้รับจ้าง */
  lateByContractor: boolean;
};

export type ContractDraft = {
  number: string;
  title: string;
  employer: string;
  contractor: string;
  /** วงเงินตามสัญญา (บาท) ตามที่พิมพ์ */
  value: string;
  /** วันลงนามสัญญา ISO ค.ศ. */
  signedOn: string;
  /** เดือนที่เปิดซองประกวดราคา รูป `2568-09` (พ.ศ.) ส่วนที่ยังไม่เลือกเป็นข้อความว่าง เช่น `2568-` */
  bidOpenedMonth: string;
  /** เดือนที่หัวหน้าหน่วยงานเห็นชอบราคากลาง รูปเดียวกับข้างบน */
  medianApprovedMonth: string;
  /** วันส่งมอบงานงวดสุดท้าย ISO ค.ศ. ไม่บังคับ */
  finalDeliveryOn: string;
};

/**
 * งานหนึ่งชุด — หนึ่งสูตร หลายงวด
 *
 * `indices` เก็บตามคีย์เดือน แล้วตามตัวแปร งวดที่ส่งมอบเดือนเดียวกันจึงใช้ค่าดัชนีชุดเดียวกันเสมอ
 * และไม่มีช่องผลคำนวณใดอยู่ในรูปนี้ — ผลคำนวณเกิดใหม่ทุกครั้งจากของที่กรอก
 */
export type EscalationDraft = {
  contract: ContractDraft;
  formulaId: string;
  periods: PeriodDraft[];
  indices: Record<string, Record<string, string>>;
};

export function blankPeriod(id: string): PeriodDraft {
  return { id, no: "", description: "", amount: "", deliveredOn: "", lateByContractor: false };
}

export function blankDraft(): EscalationDraft {
  return {
    contract: {
      number: "",
      title: "",
      employer: "",
      contractor: "",
      value: "",
      signedOn: "",
      bidOpenedMonth: "",
      medianApprovedMonth: "",
      finalDeliveryOn: ""
    },
    formulaId: "",
    periods: [],
    indices: {}
  };
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const inYearRange = (beYear: number) => beYear >= MIN_BUDDHIST_YEAR && beYear <= MAX_BUDDHIST_YEAR;

/**
 * ISO ค.ศ. → วันที่ พ.ศ. รูปที่แกนคำนวณต้องการ (`2025-11-14` → `2568-11-14`)
 *
 * คืน null เมื่อรูปไม่ตรง ไม่ใช่วันจริง หรือปี พ.ศ. ที่ได้อยู่นอก 2500–2699
 */
export function isoToBuddhistDate(iso: string): string | null {
  const match = ISO_DATE.exec(iso.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > lastDay) return null;
  const beYear = year + 543;
  if (!inYearRange(beYear)) return null;
  return `${beYear}-${match[2]}-${match[3]}`;
}

/** วันที่ พ.ศ. → คีย์เดือน (`2568-11-14` → `2568-11`) */
export function monthKeyOf(buddhistDate: string): string {
  return buddhistDate.slice(0, 7);
}

const MONTH_KEY = /^(\d{4})-(\d{2})$/;

/** ตรวจคีย์เดือน พ.ศ. ที่ประกอบจากช่องเลือกเดือนกับช่องปี คืนคีย์เดิมเมื่อถูก null เมื่อยังไม่ครบหรือผิด */
export function parseBuddhistMonth(raw: string): string | null {
  const match = MONTH_KEY.exec(raw.trim());
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  if (!inYearRange(Number(match[1]))) return null;
  return `${match[1]}-${match[2]}`;
}

/** คีย์เดือนสำหรับแสดงผล (`2568-09` → `กันยายน 2568`) คีย์ที่ไม่ถูกต้องคืนตามเดิม */
export function formatMonthKey(key: string): string {
  const parsed = parseBuddhistMonth(key);
  if (parsed === null) return key;
  const [year, month] = parsed.split("-");
  return `${THAI_MONTH_FULL[Number(month) - 1]} ${year}`;
}

/** แยกคีย์เดือนที่อาจยังกรอกไม่ครบ (`2568-` หรือ `-09`) เป็นสองช่องของหน้าจอ */
export function splitMonthKey(raw: string): { year: string; month: string } {
  const [year = "", month = ""] = raw.split("-");
  return { year, month };
}

/** ประกอบสองช่องของหน้าจอกลับเป็นคีย์เดือน ช่องว่างทั้งคู่ได้ข้อความว่าง */
export function joinMonthKey(year: string, month: string): string {
  return year === "" && month === "" ? "" : `${year}-${month}`;
}

export type IndexRejection = "empty" | "not_a_number" | "not_positive" | "too_many_decimals" | "too_large";

export type IndexParseResult = { ok: true; value: number } | { ok: false; reason: IndexRejection };

/** อ่านค่าดัชนีที่พิมพ์: ตัวเลขมากกว่าศูนย์ ทศนิยมไม่เกิน 3 ตำแหน่ง ไม่เกิน 100000 */
export function parseIndexValue(raw: string): IndexParseResult {
  const cleaned = raw.trim();
  if (cleaned === "") return { ok: false, reason: "empty" };
  if (/^-/.test(cleaned)) return { ok: false, reason: "not_positive" };
  if (!/^\d*(\.\d*)?$/.test(cleaned) || cleaned === ".") return { ok: false, reason: "not_a_number" };
  const [, decimals = ""] = cleaned.split(".");
  if (decimals.length > INDEX_MAX_DECIMALS) return { ok: false, reason: "too_many_decimals" };
  const value = Number(cleaned);
  if (!(value > 0)) return { ok: false, reason: "not_positive" };
  if (value > INDEX_MAX_VALUE) return { ok: false, reason: "too_large" };
  return { ok: true, value };
}
