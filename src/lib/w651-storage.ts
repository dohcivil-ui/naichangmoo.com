import { MAX_ROWS, type DraftRow } from "./w651-input";

/**
 * เก็บงานปรับลดราคา BOQ ที่ทำค้างไว้ในเบราว์เซอร์ — แบบแผนเดียวกับ `work-plan-storage.ts`
 *
 * แอปนี้ไม่มีบัญชีและไม่ส่งงานขึ้นเซิร์ฟเวอร์ ที่เก็บนี้จึงเป็นที่เดียวที่งานอยู่
 *
 * เก็บ **สตริงตามที่ผู้ใช้พิมพ์** ไม่ใช่ค่าที่แปลงแล้ว ด้วยสองเหตุผล: `JSON.stringify` โยน TypeError
 * เมื่อเจอ BigInt และช่องที่ผู้ใช้พิมพ์ผิดต้องกลับมาให้เขาแก้ได้ตามที่พิมพ์ไว้ ไม่ใช่หายไปเพราะอ่านไม่ผ่าน
 *
 * อ่านไม่ผ่านให้คืน null แล้วเริ่มใหม่ ห้ามโยนจนหน้าขาว
 */

export const BOQ_REDUCTION_STORAGE_KEY = "naichangmoo.boq-reduction.v1";
export const BOQ_REDUCTION_SCHEMA_VERSION = 1;

export type RecalculatedOutcome = "not_yet" | "refused" | "reduced";

export type BoqReductionSnapshot = {
  project: { name: string; agency: string; contractor: string; budget: string };
  bid: string;
  southernBorder: boolean;
  receiverRowId: string | null;
  rows: DraftRow[];
  recalculated: { newCentral: string; budget: string; outcome: RecalculatedOutcome; negotiated: string };
};

const ROW_KINDS = new Set<DraftRow["kind"]>(["group", "subgroup", "heading", "item"]);
const OUTCOMES = new Set<RecalculatedOutcome>(["not_yet", "refused", "reduced"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const str = (value: unknown): string => (typeof value === "string" ? value : "");

export function serialiseBoqReduction(snapshot: BoqReductionSnapshot): string {
  return JSON.stringify({
    schemaVersion: BOQ_REDUCTION_SCHEMA_VERSION,
    project: snapshot.project,
    bid: snapshot.bid,
    southernBorder: snapshot.southernBorder,
    receiverRowId: snapshot.receiverRowId,
    rows: snapshot.rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      no: row.no,
      title: row.title,
      unit: row.unit,
      quantity: row.quantity,
      cost: row.cost,
      factor: row.factor,
      central: row.central,
      special: row.special
    })),
    recalculated: snapshot.recalculated
  });
}

/**
 * อ่านกลับ คืน null เมื่อรูปร่างไม่ตรง รุ่นไม่ตรง หรือแถวเกินเพดาน
 *
 * แถวที่ไม่มี id หรือชนิดไม่รู้จักทำให้ทั้งก้อนเป็น null เพราะแถวรับส่วนต่างและโครงกลุ่มอ้างถึงแถวด้วย id
 * ส่วนช่องข้อความที่รูปร่างเพี้ยนตกไปเป็นค่าว่าง และ `special` ที่ไม่ใช่ boolean ตกไปเป็น false
 */
export function parseBoqReduction(raw: string | null): BoqReductionSnapshot | null {
  if (!raw) return null;

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isRecord(value) || value.schemaVersion !== BOQ_REDUCTION_SCHEMA_VERSION) return null;
  if (!Array.isArray(value.rows) || value.rows.length > MAX_ROWS) return null;

  const rows: DraftRow[] = [];
  for (const entry of value.rows) {
    if (!isRecord(entry)) return null;
    const id = str(entry.id);
    const kind = entry.kind;
    if (id === "" || typeof kind !== "string" || !ROW_KINDS.has(kind as DraftRow["kind"])) return null;
    rows.push({
      id,
      kind: kind as DraftRow["kind"],
      no: str(entry.no),
      title: str(entry.title),
      unit: str(entry.unit),
      quantity: str(entry.quantity),
      cost: str(entry.cost),
      factor: str(entry.factor),
      central: str(entry.central),
      special: typeof entry.special === "boolean" ? entry.special : false
    });
  }

  const project = isRecord(value.project) ? value.project : {};
  const recalculated = isRecord(value.recalculated) ? value.recalculated : {};
  const outcome = recalculated.outcome;

  return {
    project: { name: str(project.name), agency: str(project.agency), contractor: str(project.contractor), budget: str(project.budget) },
    bid: str(value.bid),
    southernBorder: typeof value.southernBorder === "boolean" ? value.southernBorder : false,
    receiverRowId: typeof value.receiverRowId === "string" && value.receiverRowId !== "" ? value.receiverRowId : null,
    rows,
    recalculated: {
      newCentral: str(recalculated.newCentral),
      budget: str(recalculated.budget),
      outcome: typeof outcome === "string" && OUTCOMES.has(outcome as RecalculatedOutcome) ? (outcome as RecalculatedOutcome) : "not_yet",
      negotiated: str(recalculated.negotiated)
    }
  };
}

const STORE_CHANGED = "naichangmoo:boq-reduction-store";
const SERVER_RAW = "";
let lastSaveFailed = false;

/**
 * เขียนลงเบราว์เซอร์ คืน false เมื่อเขียนไม่ได้ (หน้าต่างส่วนตัว ปิดการเก็บข้อมูลเว็บ พื้นที่เต็ม)
 * ห้ามกลืนเงียบ เพราะผู้ใช้จะเข้าใจว่างานถูกเก็บแล้ว
 */
export function saveBoqReduction(snapshot: BoqReductionSnapshot): boolean {
  if (typeof window === "undefined") return false;
  let ok = false;
  try {
    window.localStorage.setItem(BOQ_REDUCTION_STORAGE_KEY, serialiseBoqReduction(snapshot));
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

export function subscribeBoqReductionStore(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(STORE_CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(STORE_CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function getBoqReductionRaw(): string {
  if (typeof window === "undefined") return SERVER_RAW;
  try {
    return window.localStorage.getItem(BOQ_REDUCTION_STORAGE_KEY) ?? SERVER_RAW;
  } catch {
    return SERVER_RAW;
  }
}

/** สแนปช็อตฝั่งเซิร์ฟเวอร์คงที่เสมอ เพื่อให้การ hydrate ตรงกันแล้วค่อยสลับเป็นของจริง */
export const getBoqReductionServerRaw = (): string => SERVER_RAW;

/** true เมื่อการเขียนครั้งล่าสุดล้มเหลว ใช้บอกผู้ใช้ว่างานที่ทำอยู่จะหาย */
export const getBoqSaveFailed = (): boolean => lastSaveFailed;

export function clearBoqReduction(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(BOQ_REDUCTION_STORAGE_KEY);
  } catch {
    // ลบไม่ได้ก็ไม่เป็นไร รอบหน้าที่อ่านไม่ผ่านจะถูกทิ้งเองอยู่แล้ว
  }
}
