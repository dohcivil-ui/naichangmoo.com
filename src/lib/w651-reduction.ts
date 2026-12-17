import dataset from "@/data/cgd/cgd-w651-be2568.json";

/**
 * การปรับลดราคา BOQ ตามหนังสือ กค (กวจ) 0405.3/ว 651 ลงวันที่ 26 กันยายน 2568
 *
 * ข้อ 1.2.2 ให้หน่วยงานของรัฐปรับราคาทุกรายการในแบบแสดงรายการ ปริมาณงาน และราคา ลงตามสัดส่วน
 * เดียวกันเทียบกับราคากลาง แล้วแนบท้ายสัญญา ตัวเลขที่โมดูลนี้คืนออกไปจึงไปอยู่ในเอกสารสัญญาราชการ
 * ผิดแล้วมีคนต้องรับผิดชอบ ทุกอย่างจึงเดินบนจำนวนเต็ม (เงินเป็นสตางค์แบบ bigint) และปฏิเสธพร้อม
 * เหตุผลเมื่อข้อมูลไม่พอ ไม่มีการเดาแทน
 *
 * หนังสือไม่ได้เขียนกติกาปัดเศษเป็นถ้อยคำ กติกาข้างล่างอนุมานจากตัวเลขในตัวอย่างของสิ่งที่ส่งมาด้วย 1
 * และพิสูจน์ด้วย golden test สี่ชุด (หลักฐานอยู่ที่ `method.roundingEvidence` ของไฟล์ข้อมูล)
 *
 *   - ร้อยละ ราคาที่ปรับลด และราคาต่อหน่วย **ตัดทิ้ง** ที่ 2 ตำแหน่ง
 *   - ราคากลางของรายการ (ค่างานต้นทุน × Factor F) และการบวกร้อยละ 5 ของชายแดนใต้ **ปัดปกติ**
 *
 * ตัวเลขทางการคือราคาที่ปรับลดของแต่ละรายการ ราคาต่อหน่วยเป็นผลหารที่ตามมา คูณกลับแล้ว
 * จึงไม่จำเป็นต้องเท่าเดิม (แถวเสาเหล็กของตัวอย่างที่ 1: 61,949.91 × 100 ≠ 6,194,991.36)
 */

/** จำนวน 1.000 เก็บเป็น 1000n (ทศนิยมได้ 3 ตำแหน่ง) */
export const QUANTITY_SCALE = 1000n;
/** Factor F 1.2592 เก็บเป็น 12592n (4 ตำแหน่งตามที่ ปร.5 พิมพ์) */
export const FACTOR_SCALE = 10000n;
/** ร้อยละ 1.57 เก็บเป็น 157n basis points และตัวคูณ 0.9843 เก็บเป็น 9843n */
export const BP_SCALE = 10000n;

export type W651Row =
  | { kind: "group" | "subgroup" | "heading"; id: string; no: string; title: string }
  | {
      kind: "item";
      id: string;
      no: string;
      title: string;
      unit: string;
      quantityMilli: bigint;
      /** เก็บไว้แสดงและส่งออกเท่านั้น การคำนวณใช้ centralSatang */
      costSatang: bigint | null;
      /** เก็บไว้แสดงและส่งออกเท่านั้น การคำนวณใช้ centralSatang */
      factorTenThousandths: bigint | null;
      /** ราคากลางของแถว ก่อนบวกร้อยละ 5 ของชายแดนใต้ */
      centralSatang: bigint;
      special: boolean;
    };

export type W651Input = {
  rows: readonly W651Row[];
  bidSatang: bigint;
  southernBorder: boolean;
  receiverRowId: string | null;
};

type ItemRow = Extract<W651Row, { kind: "item" }>;

/** ราคากลางของรายการ = ค่างานต้นทุน × Factor F ปัดปกติที่ 2 ตำแหน่ง (53,868 × 1.3607 = 73,298.1876 → 73,298.19) */
export function centralFromCost(costSatang: bigint, factorTenThousandths: bigint): bigint {
  return (costSatang * factorTenThousandths + FACTOR_SCALE / 2n) / FACTOR_SCALE;
}

/** ราคากลางบวกเพิ่มร้อยละ 5 ของงานใน 3 จังหวัดชายแดนภาคใต้ ปัดปกติรายแถว */
export function withSouthernUplift(satang: bigint): bigint {
  return (satang * 105n + 50n) / 100n;
}

export type RateRejection = "no_adjustable_amount" | "bid_not_above_special" | "bid_not_below_central";

export type ReductionRate = {
  /** (1) ราคากลางหักค่าใช้จ่ายพิเศษ */
  netCentralSatang: bigint;
  /** (2) ราคาที่เสนอหักค่าใช้จ่ายพิเศษ */
  netBidSatang: bigint;
  /** (3) = (1) − (2) */
  differenceSatang: bigint;
  /** (3) เทียบ (1) เป็นร้อยละ ตัดทิ้งที่ 2 ตำแหน่ง */
  percentBp: bigint;
  /** 1 − ร้อยละ/100 */
  multiplierBp: bigint;
};

export function reductionRate(a: {
  centralTotalSatang: bigint;
  specialTotalSatang: bigint;
  bidSatang: bigint;
}): { ok: true; rate: ReductionRate } | { ok: false; reason: RateRejection } {
  const netCentralSatang = a.centralTotalSatang - a.specialTotalSatang;
  const netBidSatang = a.bidSatang - a.specialTotalSatang;
  const differenceSatang = netCentralSatang - netBidSatang;
  if (netCentralSatang <= 0n) return { ok: false, reason: "no_adjustable_amount" };
  if (netBidSatang <= 0n) return { ok: false, reason: "bid_not_above_special" };
  // หนังสือมีแต่กรณีราคาเสนอต่ำกว่าราคากลาง การปรับเพิ่มทั้งตารางไม่มีในหนังสือ จึงไม่เดา
  if (differenceSatang <= 0n) return { ok: false, reason: "bid_not_below_central" };
  // หารจำนวนเต็มของค่าไม่ติดลบ = ตัดทิ้ง (1.5789 → 1.57)
  const percentBp = (differenceSatang * BP_SCALE) / netCentralSatang;
  return {
    ok: true,
    rate: { netCentralSatang, netBidSatang, differenceSatang, percentBp, multiplierBp: BP_SCALE - percentBp }
  };
}

export type ReductionRejection =
  | { reason: "no_items" }
  | { reason: "bid_not_positive" }
  | { reason: "quantity_not_positive"; rowId: string }
  | { reason: "central_not_positive"; rowId: string }
  | { reason: RateRejection }
  | { reason: "receiver_not_eligible"; rowId: string }
  | { reason: "receiver_would_not_be_positive"; rowId: string; wouldBeSatang: bigint };

export type ResultLine =
  | { kind: "group" | "subgroup" | "heading"; id: string; no: string; title: string }
  | {
      kind: "item";
      id: string;
      no: string;
      title: string;
      unit: string;
      quantityMilli: bigint;
      costSatang: bigint | null;
      factorTenThousandths: bigint | null;
      baseCentralSatang: bigint;
      /** หลังบวกร้อยละ 5 เมื่อเปิดชายแดนใต้ เท่ากับ base เมื่อปิด */
      centralSatang: bigint;
      reducedSatang: bigint;
      unitPriceSatang: bigint;
      special: boolean;
      /** 0n ทุกแถว ยกเว้นแถวรับส่วนต่าง */
      receivedDeltaSatang: bigint;
    }
  | {
      kind: "subtotal";
      level: "group" | "subgroup";
      ofId: string;
      title: string;
      baseCentralSatang: bigint;
      centralSatang: bigint;
      reducedSatang: bigint;
    };

export type ReductionResult = {
  southernBorder: boolean;
  baseCentralTotalSatang: bigint;
  centralTotalSatang: bigint;
  specialTotalSatang: bigint;
  bidSatang: bigint;
  rate: ReductionRate;
  sumBeforeDeltaSatang: bigint;
  deltaSatang: bigint;
  receiverRowId: string;
  receiverIsDefault: boolean;
  lines: readonly ResultLine[];
  /** ต้องเท่ากับ bidSatang เสมอ ตามหมายเหตุ (*) ของสิ่งที่ส่งมาด้วย 1 */
  reducedTotalSatang: bigint;
};

/**
 * แถวรับส่วนต่างตั้งต้น: รายการที่ไม่ใช่ค่าใช้จ่ายพิเศษที่ราคากลาง (หลังบวกร้อยละ 5 ถ้าเปิด) สูงสุด
 * ถ้าเท่ากันเอาแถวแรก ตามตัวอย่างในหนังสือซึ่งใส่ส่วนต่างที่แถวราคากลางสูงสุด
 */
function defaultReceiver(items: readonly ItemRow[], central: ReadonlyMap<string, bigint>): string | null {
  let best: { id: string; central: bigint } | null = null;
  for (const item of items) {
    if (item.special) continue;
    const value = central.get(item.id) ?? 0n;
    if (best === null || value > best.central) best = { id: item.id, central: value };
  }
  return best?.id ?? null;
}

export function reduceBoq(
  input: W651Input
): { ok: true; result: ReductionResult } | { ok: false; rejections: readonly ReductionRejection[] } {
  const items = input.rows.filter((row): row is ItemRow => row.kind === "item");

  // 1. ตรวจครบทุกแถวก่อนคืน ผู้ใช้จะได้แก้ทีเดียว ไม่ใช่ทีละแถว
  const rejections: ReductionRejection[] = [];
  if (items.length === 0) rejections.push({ reason: "no_items" });
  if (input.bidSatang <= 0n) rejections.push({ reason: "bid_not_positive" });
  for (const item of items) {
    if (item.quantityMilli <= 0n) rejections.push({ reason: "quantity_not_positive", rowId: item.id });
    if (item.centralSatang <= 0n) rejections.push({ reason: "central_not_positive", rowId: item.id });
  }
  if (rejections.length > 0) return { ok: false, rejections };

  // 2–3. ราคากลางรายแถว (บวกร้อยละ 5 รายแถวก่อน แล้วรวมจากแถวที่ปัดแล้ว)
  const central = new Map<string, bigint>();
  let baseCentralTotalSatang = 0n;
  let centralTotalSatang = 0n;
  let specialTotalSatang = 0n;
  for (const item of items) {
    const value = input.southernBorder ? withSouthernUplift(item.centralSatang) : item.centralSatang;
    central.set(item.id, value);
    baseCentralTotalSatang += item.centralSatang;
    centralTotalSatang += value;
    if (item.special) specialTotalSatang += value;
  }

  // 4. ร้อยละและตัวคูณ
  const rated = reductionRate({ centralTotalSatang, specialTotalSatang, bidSatang: input.bidSatang });
  if (!rated.ok) return { ok: false, rejections: [{ reason: rated.reason }] };
  const { rate } = rated;

  // 5–6. ราคาที่ปรับลดรายแถว ตัดทิ้ง แถวค่าใช้จ่ายพิเศษคงเดิม
  const reduced = new Map<string, bigint>();
  let sumBeforeDeltaSatang = 0n;
  for (const item of items) {
    const value = central.get(item.id) ?? 0n;
    const next = item.special ? value : (value * rate.multiplierBp) / BP_SCALE;
    reduced.set(item.id, next);
    sumBeforeDeltaSatang += next;
  }
  const deltaSatang = input.bidSatang - sumBeforeDeltaSatang;

  // 7. แถวรับส่วนต่าง
  let receiverRowId: string;
  if (input.receiverRowId !== null) {
    const chosen = items.find((item) => item.id === input.receiverRowId);
    if (!chosen || chosen.special) {
      return { ok: false, rejections: [{ reason: "receiver_not_eligible", rowId: input.receiverRowId }] };
    }
    receiverRowId = chosen.id;
  } else {
    const fallback = defaultReceiver(items, central);
    // ไม่เกิดจริง เพราะ (1) > 0 แปลว่ามีรายการที่ไม่ใช่ค่าใช้จ่ายพิเศษอย่างน้อยหนึ่งแถว
    if (fallback === null) return { ok: false, rejections: [{ reason: "no_adjustable_amount" }] };
    receiverRowId = fallback;
  }
  const wouldBeSatang = (reduced.get(receiverRowId) ?? 0n) + deltaSatang;
  if (wouldBeSatang <= 0n) {
    return { ok: false, rejections: [{ reason: "receiver_would_not_be_positive", rowId: receiverRowId, wouldBeSatang }] };
  }
  reduced.set(receiverRowId, wouldBeSatang);

  // 9. สร้างบรรทัดผลตามลำดับเดิม แทรกแถวรวมของกลุ่มย่อยและกลุ่ม
  type Open = { id: string; title: string; hasItem: boolean; base: bigint; central: bigint; reduced: bigint };
  const lines: ResultLine[] = [];
  let openGroup: Open | null = null;
  let openSubgroup: Open | null = null;
  const open = (row: { id: string; title: string }): Open => ({
    id: row.id,
    title: row.title,
    hasItem: false,
    base: 0n,
    central: 0n,
    reduced: 0n
  });
  const close = (level: "group" | "subgroup", block: Open | null) => {
    if (block === null || !block.hasItem) return;
    lines.push({
      kind: "subtotal",
      level,
      ofId: block.id,
      title: block.title,
      baseCentralSatang: block.base,
      centralSatang: block.central,
      reducedSatang: block.reduced
    });
  };

  let reducedTotalSatang = 0n;
  for (const row of input.rows) {
    if (row.kind !== "item") {
      if (row.kind === "group") {
        close("subgroup", openSubgroup);
        close("group", openGroup);
        openSubgroup = null;
        openGroup = open(row);
      } else if (row.kind === "subgroup") {
        close("subgroup", openSubgroup);
        openSubgroup = open(row);
      }
      // หัวข้อย่อยไม่มีตัวเลขและไม่ปิดอะไร
      lines.push({ kind: row.kind, id: row.id, no: row.no, title: row.title });
      continue;
    }

    const centralSatang = central.get(row.id) ?? 0n;
    const reducedSatang = reduced.get(row.id) ?? 0n;
    // 8. ราคาต่อหน่วย = ราคาที่ปรับลด ÷ จำนวน ตัดทิ้ง คิดหลังเกลี่ยส่วนต่างแล้ว
    const unitPriceSatang = (reducedSatang * QUANTITY_SCALE) / row.quantityMilli;
    reducedTotalSatang += reducedSatang;
    for (const block of [openSubgroup, openGroup]) {
      if (block === null) continue;
      block.hasItem = true;
      block.base += row.centralSatang;
      block.central += centralSatang;
      block.reduced += reducedSatang;
    }
    lines.push({
      kind: "item",
      id: row.id,
      no: row.no,
      title: row.title,
      unit: row.unit,
      quantityMilli: row.quantityMilli,
      costSatang: row.costSatang,
      factorTenThousandths: row.factorTenThousandths,
      baseCentralSatang: row.centralSatang,
      centralSatang,
      reducedSatang,
      unitPriceSatang,
      special: row.special,
      receivedDeltaSatang: row.id === receiverRowId ? deltaSatang : 0n
    });
  }
  close("subgroup", openSubgroup);
  close("group", openGroup);

  return {
    ok: true,
    result: {
      southernBorder: input.southernBorder,
      baseCentralTotalSatang,
      centralTotalSatang,
      specialTotalSatang,
      bidSatang: input.bidSatang,
      rate,
      sumBeforeDeltaSatang,
      deltaSatang,
      receiverRowId,
      receiverIsDefault: input.receiverRowId === null,
      lines,
      reducedTotalSatang
    }
  };
}

/** basis points เป็นร้อยละสองตำแหน่ง: 157n → "1.57" */
export function formatPercentBp(bp: bigint): string {
  return `${bp / 100n}.${(bp % 100n).toString().padStart(2, "0")}`;
}

/** basis points เป็นตัวคูณสี่ตำแหน่ง: 9843n → "0.9843" */
export function formatMultiplierBp(bp: bigint): string {
  return `${bp / BP_SCALE}.${(bp % BP_SCALE).toString().padStart(4, "0")}`;
}

/** จำนวนแสดงอย่างน้อย 2 ตำแหน่ง และ 3 ตำแหน่งเมื่อหลักที่สามไม่ใช่ศูนย์: 100000n → "100.00", 1234n → "1.234" */
export function formatQuantityMilli(q: bigint): string {
  const integerPart = (q / QUANTITY_SCALE).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (q % QUANTITY_SCALE).toString().padStart(3, "0");
  return `${integerPart}.${fraction.endsWith("0") ? fraction.slice(0, 2) : fraction}`;
}

// ---------------------------------------------------------------------------
// ข้อ 1.2.4 — BOQ คลาดเคลื่อนจากแบบ ต้องคำนวณราคากลางใหม่
// ---------------------------------------------------------------------------

export type Negotiation = { outcome: "not_yet" } | { outcome: "refused" } | { outcome: "reduced"; negotiatedSatang: bigint };
export type Comparison = "below" | "equal" | "above";

export type RecalculatedVerdict =
  | { kind: "invalid"; reason: "amount_not_positive" | "negotiated_not_lower_than_bid" }
  | { kind: "reduce_and_sign"; clause: "1.2.4 (1)" | "1.2.4 (2.1)"; follow: readonly ["1.2.2", "1.2.3"]; priceToUseSatang: bigint }
  | { kind: "negotiate"; clause: "1.2.4 (2)" }
  | { kind: "sign_without_reduction"; clause: "1.2.4 (2.2)"; follow: readonly ["1.2.3"] }
  | { kind: "cancel"; clause: "1.2.4 (2.3)"; because: "refused" | "still_above_budget" }
  | { kind: "not_specified"; stage: "initial" | "after_negotiation"; versusCentral: Comparison; versusBudget: Comparison };

const compare = (a: bigint, b: bigint): Comparison => (a < b ? "below" : a > b ? "above" : "equal");

/**
 * จัดกรณีตามข้อ 1.2.4 · กรณีที่หนังสือไม่ได้พูดถึง (รวมกรณีผสม เช่น ต่ำกว่าราคากลางใหม่แต่สูงกว่า
 * วงเงิน) คืน `not_specified` ให้หน้าจอบอกผู้ใช้ไปปรึกษาเจ้าหน้าที่พัสดุ ไม่เดาว่าเป็นข้อใด
 */
export function classifyRecalculatedCase(a: {
  winnerBidSatang: bigint;
  newCentralSatang: bigint;
  budgetSatang: bigint;
  negotiation: Negotiation;
}): RecalculatedVerdict {
  const { winnerBidSatang: bid, newCentralSatang: central, budgetSatang: budget, negotiation } = a;
  const negotiatedNotPositive = negotiation.outcome === "reduced" && negotiation.negotiatedSatang <= 0n;
  if (bid <= 0n || central <= 0n || budget <= 0n || negotiatedNotPositive) {
    return { kind: "invalid", reason: "amount_not_positive" };
  }

  if (bid < central && bid < budget) {
    return { kind: "reduce_and_sign", clause: "1.2.4 (1)", follow: ["1.2.2", "1.2.3"], priceToUseSatang: bid };
  }
  if (!(bid > central && bid > budget)) {
    return { kind: "not_specified", stage: "initial", versusCentral: compare(bid, central), versusBudget: compare(bid, budget) };
  }

  if (negotiation.outcome === "not_yet") return { kind: "negotiate", clause: "1.2.4 (2)" };
  if (negotiation.outcome === "refused") return { kind: "cancel", clause: "1.2.4 (2.3)", because: "refused" };

  const price = negotiation.negotiatedSatang;
  if (price >= bid) return { kind: "invalid", reason: "negotiated_not_lower_than_bid" };
  if (price > budget) return { kind: "cancel", clause: "1.2.4 (2.3)", because: "still_above_budget" };
  if (price < central && price < budget) {
    return { kind: "reduce_and_sign", clause: "1.2.4 (2.1)", follow: ["1.2.2", "1.2.3"], priceToUseSatang: price };
  }
  if (price === central && price === budget) {
    return { kind: "sign_without_reduction", clause: "1.2.4 (2.2)", follow: ["1.2.3"] };
  }
  return {
    kind: "not_specified",
    stage: "after_negotiation",
    versusCentral: compare(price, central),
    versusBudget: compare(price, budget)
  };
}

// ---------------------------------------------------------------------------
// ชุดข้อมูลอ้างอิง
// ---------------------------------------------------------------------------

/** ที่มาของหนังสือ (เลขที่ วันที่ URL sha256) — ไม่เก็บ PDF ใน repo */
export const w651Source = dataset.source;
/** กติกาปัดเศษที่อนุมานจากตัวอย่าง พร้อมหลักฐาน */
export const w651Method = dataset.method;
/** ข้อความที่คัดลอกจากหนังสือ อ่านเทียบกับภาพหน้าแล้ว */
export const w651Quotes = dataset.quotes;
/** ตัวอย่างในสิ่งที่ส่งมาด้วย 1 ชุดเดียวกับที่ golden test ใช้ */
export const w651Examples = dataset.examples;
