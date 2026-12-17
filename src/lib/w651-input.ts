import { parseBaht, type BahtRejection } from "./thai-baht";
import { centralFromCost, type W651Row } from "./w651-reduction";

/**
 * ชั้นอ่านค่าของแอปปรับลดราคา BOQ (ว 651)
 *
 * หน้าจอเก็บทุกช่องเป็นสตริงตามที่ผู้ใช้พิมพ์ ไฟล์นี้แปลงเป็น `W651Row` ที่โมดูลคำนวณรับ
 * และบอกทุกช่องที่อ่านไม่ได้พร้อมเหตุผล แถวที่มีข้อผิดพลาดไม่ถูกส่งต่อ เพราะการคำนวณ
 * ที่ทิ้งแถวไปเงียบ ๆ ให้ยอดรวมที่ดูถูกแต่ผิด
 *
 * อีกครึ่งหนึ่งคือการวางจาก Excel: ผู้ใช้คัดลอกตารางมาเป็นข้อความคั่นด้วย tab
 * รูปแบบคอลัมน์ตัดสินจากจำนวนคอลัมน์สูงสุดของทั้งก้อน แถวที่จัดเข้าชนิดใดไม่ได้ถูกข้าม
 * พร้อมเลขบรรทัด ให้ผู้ใช้เห็นว่าอะไรไม่ได้เข้ามา
 */

export type DraftRow = {
  id: string;
  kind: "group" | "subgroup" | "heading" | "item";
  no: string;
  title: string;
  unit: string;
  quantity: string;
  cost: string;
  factor: string;
  central: string;
  special: boolean;
};

export type InputIssueCode =
  | "required"
  | "not_a_number"
  | "not_positive"
  | "too_many_decimals"
  | "too_large"
  | "factor_required_with_cost"
  | "central_differs_from_cost_times_factor";

export type InputIssue = {
  rowId: string;
  field: "quantity" | "cost" | "factor" | "central";
  severity: "error" | "warning";
  code: InputIssueCode;
  computedSatang?: bigint;
};

type NumberRejection = "required" | "not_a_number" | "not_positive" | "too_many_decimals" | "too_large";

/** จำนวนหลักหน้าจุดสูงสุดที่รับ — กันค่าที่พิมพ์ผิดจนเป็นเลขยาวผิดธรรมชาติ */
const MAX_QUANTITY_DIGITS = 12;
const MAX_FACTOR_DIGITS = 3;

/** ทศนิยมไม่ติดลบที่มีหลักได้ไม่เกินที่กำหนด คืนเป็นจำนวนเต็มตามสเกล */
function parseScaled(raw: string, places: number, maxDigits: number): { ok: true; value: bigint } | { ok: false; code: NumberRejection } {
  const cleaned = raw.trim().replace(/,/g, "").replace(/^\+/, "");
  if (cleaned === "") return { ok: false, code: "required" };
  if (/^-\d*(\.\d*)?$/.test(cleaned) && cleaned !== "-") return { ok: false, code: "not_positive" };
  if (!/^\d*(\.\d*)?$/.test(cleaned) || cleaned === ".") return { ok: false, code: "not_a_number" };
  const [whole = "", fraction = ""] = cleaned.split(".");
  if (fraction.length > places) return { ok: false, code: "too_many_decimals" };
  if (whole.replace(/^0+/, "").length > maxDigits) return { ok: false, code: "too_large" };
  const value = BigInt(whole === "" ? "0" : whole) * 10n ** BigInt(places) + BigInt(fraction.padEnd(places, "0") || "0");
  if (value <= 0n) return { ok: false, code: "not_positive" };
  return { ok: true, value };
}

/** จำนวน ทศนิยมได้ไม่เกิน 3 ตำแหน่ง ต้องมากกว่าศูนย์ */
export function parseQuantity(raw: string): { ok: true; milli: bigint } | { ok: false; code: NumberRejection } {
  const parsed = parseScaled(raw, 3, MAX_QUANTITY_DIGITS);
  return parsed.ok ? { ok: true, milli: parsed.value } : parsed;
}

/** Factor F / VAT ทศนิยมได้ไม่เกิน 4 ตำแหน่ง ต้องมากกว่าศูนย์ */
export function parseFactor(raw: string): { ok: true; tenThousandths: bigint } | { ok: false; code: NumberRejection } {
  const parsed = parseScaled(raw, 4, MAX_FACTOR_DIGITS);
  return parsed.ok ? { ok: true, tenThousandths: parsed.value } : parsed;
}

const BAHT_CODE: Record<BahtRejection, NumberRejection> = {
  empty: "required",
  not_a_number: "not_a_number",
  negative: "not_positive",
  too_many_decimals: "too_many_decimals",
  too_large: "too_large"
};

function parseMoney(raw: string): { ok: true; satang: bigint } | { ok: false; code: NumberRejection } {
  const parsed = parseBaht(raw);
  return parsed.ok ? parsed : { ok: false, code: BAHT_CODE[parsed.reason] };
}

const isBlank = (raw: string) => raw.trim() === "";

/**
 * แปลงแถวที่ผู้ใช้กรอกเป็นแถวที่โมดูลคำนวณรับ
 *
 * ราคากลางที่กรอกชนะเสมอ เพราะเป็นตัวเลขที่หน่วยงานประกาศ ถ้าว่างจึงคิดจากค่างานต้นทุน × Factor
 * ถ้ามีครบสามช่องและไม่เท่ากัน ใช้ค่าที่กรอกแล้วเตือน ไม่บล็อก
 */
export function toW651Rows(drafts: readonly DraftRow[]): { rows: W651Row[]; issues: InputIssue[] } {
  const rows: W651Row[] = [];
  const issues: InputIssue[] = [];

  for (const draft of drafts) {
    if (draft.kind !== "item") {
      rows.push({ kind: draft.kind, id: draft.id, no: draft.no, title: draft.title });
      continue;
    }

    const rowIssues: InputIssue[] = [];
    const error = (field: InputIssue["field"], code: InputIssueCode) =>
      rowIssues.push({ rowId: draft.id, field, severity: "error", code });

    const quantity = parseQuantity(draft.quantity);
    if (!quantity.ok) error("quantity", quantity.code);

    const cost = isBlank(draft.cost) ? null : parseMoney(draft.cost);
    if (cost && !cost.ok) error("cost", cost.code);
    const factor = isBlank(draft.factor) ? null : parseFactor(draft.factor);
    if (factor && !factor.ok) error("factor", factor.code);

    const costSatang = cost?.ok ? cost.satang : null;
    const factorTenThousandths = factor?.ok ? factor.tenThousandths : null;
    const computed = costSatang !== null && factorTenThousandths !== null ? centralFromCost(costSatang, factorTenThousandths) : null;

    let centralSatang: bigint | null = null;
    if (!isBlank(draft.central)) {
      const central = parseMoney(draft.central);
      if (!central.ok) error("central", central.code);
      else if (central.satang <= 0n) error("central", "not_positive");
      else {
        centralSatang = central.satang;
        if (computed !== null && computed !== central.satang) {
          rowIssues.push({
            rowId: draft.id,
            field: "central",
            severity: "warning",
            code: "central_differs_from_cost_times_factor",
            computedSatang: computed
          });
        }
      }
    } else if (cost !== null && factor === null) {
      error("factor", "factor_required_with_cost");
    } else if (cost === null) {
      error("central", "required");
    } else if (computed !== null) {
      if (computed <= 0n) error("central", "not_positive");
      else centralSatang = computed;
    }
    // ช่องต้นทุนหรือ Factor ที่อ่านไม่ได้ถูกรายงานไว้แล้วข้างบน ไม่ต้องซ้ำที่ราคากลาง

    issues.push(...rowIssues);
    if (rowIssues.some((issue) => issue.severity === "error") || !quantity.ok || centralSatang === null) continue;

    rows.push({
      kind: "item",
      id: draft.id,
      no: draft.no,
      title: draft.title,
      unit: draft.unit,
      quantityMilli: quantity.milli,
      costSatang,
      factorTenThousandths,
      centralSatang,
      special: draft.special
    });
  }

  return { rows, issues };
}

// ---------------------------------------------------------------------------
// วางจาก Excel
// ---------------------------------------------------------------------------

export const MAX_ROWS = 2000;

export type PasteSkip = { line: number; reason: "blank" | "subtotal" | "unreadable"; text: string };

export type PasteOutcome =
  | {
      ok: true;
      rows: DraftRow[];
      counts: { items: number; headings: number; skipped: number };
      skipped: PasteSkip[];
    }
  | { ok: false; reason: "empty" | "too_few_columns" | "too_many_rows" };

/** ตัดช่องว่างและ NBSP หัวท้ายช่อง */
const cleanCell = (cell: string) => cell.replace(/^[\s ]+|[\s ]+$/g, "");

/** ตัวเลขจาก Excel: ลบลูกน้ำและช่องว่าง · ขีดเดียวหรือว่างคือว่าง */
const cleanNumber = (cell: string) => {
  const compact = cleanCell(cell).replace(/[,\s ]/g, "");
  return compact === "-" ? "" : compact;
};

const LOOKS_NUMERIC = /^-?\d+(\.\d+)?$/;

export function parseBoqPaste(text: string, makeId: () => string): PasteOutcome {
  // บรรทัดว่างท้ายก้อนมาจากการคัดลอกของ Excel เอง ไม่ใช่แถวของผู้ใช้
  const trimmed = text.replace(/(\r\n|\n|\r)+$/, "");
  if (trimmed.trim() === "") return { ok: false, reason: "empty" };

  const lines = trimmed.split(/\r\n|\n|\r/).map((line) => line.split("\t").map(cleanCell));
  const columns = Math.max(...lines.map((cells) => cells.length));
  if (columns < 5) return { ok: false, reason: "too_few_columns" };

  const rows: DraftRow[] = [];
  const skipped: PasteSkip[] = [];
  let items = 0;
  let headings = 0;
  let underSpecialGroup = false;

  lines.forEach((cells, index) => {
    const line = index + 1;
    const raw = cells.join("\t");
    const cell = (at: number) => cells[at] ?? "";
    const no = cell(0);
    const title = cell(1);
    const unit = cell(2);
    const quantity = cleanNumber(cell(3));
    const cost = columns >= 6 ? cleanNumber(cell(4)) : "";
    const factor = columns >= 6 ? cleanNumber(cell(5)) : "";
    const central = columns >= 7 ? cleanNumber(cell(6)) : columns === 5 ? cleanNumber(cell(4)) : "";
    const hasMoney = cost !== "" || factor !== "" || central !== "";

    if (cells.every((one) => one === "") || title === "รายการ") {
      skipped.push({ line, reason: "blank", text: raw });
      return;
    }
    if (title.startsWith("รวม") && quantity === "") {
      skipped.push({ line, reason: "subtotal", text: raw });
      return;
    }
    if (quantity !== "") {
      if (!LOOKS_NUMERIC.test(quantity)) {
        skipped.push({ line, reason: "unreadable", text: raw });
        return;
      }
      items += 1;
      rows.push({ id: makeId(), kind: "item", no, title, unit, quantity, cost, factor, central, special: underSpecialGroup });
      return;
    }
    if (!hasMoney) {
      const kind = /^\d+$/.test(no) ? "group" : /^\d+\.\d+/.test(no) ? "subgroup" : no === "" ? "heading" : null;
      if (kind !== null) {
        if (kind === "group") underSpecialGroup = title.includes("ค่าใช้จ่ายพิเศษ");
        headings += 1;
        rows.push({ id: makeId(), kind, no, title, unit: "", quantity: "", cost: "", factor: "", central: "", special: false });
        return;
      }
    }
    // ไม่มีจำนวนแต่มีเงิน หรือลำดับที่ไม่ใช่ตัวเลข — จัดเข้าชนิดใดไม่ได้ ข้ามพร้อมรายงาน
    skipped.push({ line, reason: "unreadable", text: raw });
  });

  if (rows.length > MAX_ROWS) return { ok: false, reason: "too_many_rows" };
  return { ok: true, rows, counts: { items, headings, skipped: skipped.length }, skipped };
}
