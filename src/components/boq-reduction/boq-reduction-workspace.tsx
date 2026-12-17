"use client";

import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { BoqReductionDocument } from "@/components/boq-reduction/boq-reduction-document";
import { Button } from "@/components/platform/button";
import { formatBaht, parseBaht } from "@/lib/thai-baht";
import { buildReductionSheet } from "@/lib/w651-export";
import { MAX_ROWS, parseBoqPaste, parseFactor, toW651Rows, type DraftRow, type InputIssue } from "@/lib/w651-input";
import {
  centralFromCost,
  classifyRecalculatedCase,
  formatMultiplierBp,
  formatPercentBp,
  formatQuantityMilli,
  reduceBoq,
  w651Quotes,
  w651Source,
  withSouthernUplift,
  type Comparison,
  type Negotiation,
  type RecalculatedVerdict,
  type ReductionRejection,
  type ReductionResult
} from "@/lib/w651-reduction";
import {
  clearBoqReduction,
  getBoqReductionRaw,
  getBoqReductionServerRaw,
  getBoqSaveFailed,
  parseBoqReduction,
  saveBoqReduction,
  serialiseBoqReduction,
  subscribeBoqReductionStore,
  type BoqReductionSnapshot,
  type RecalculatedOutcome
} from "@/lib/w651-storage";
import { buildXlsx } from "@/lib/xlsx-writer";

/**
 * หน้าทำงานของแอปปรับลดราคา BOQ ตามหนังสือ ว 651
 *
 * ไม่มีบัญชีและไม่ส่งงานขึ้นเซิร์ฟเวอร์ งานอยู่ในเบราว์เซอร์ของเครื่องนี้เท่านั้น การคำนวณทั้งหมด
 * เป็นของ `w651-reduction.ts` ไฟล์นี้มีหน้าที่รับค่าเป็นสตริงตามที่ผู้ใช้พิมพ์ ส่งให้ชั้นอ่านค่า
 * แล้วแสดงผลหรือเหตุผลที่คำนวณไม่ได้ ไม่มีตัวเลขใดคิดด้วย `number`
 */

export type BoqReductionExample = { rows: DraftRow[]; bid: string };

type Project = BoqReductionSnapshot["project"];
type Recalculated = BoqReductionSnapshot["recalculated"];

const EMPTY_PROJECT: Project = { name: "", agency: "", contractor: "", budget: "" };
const EMPTY_RECALCULATED: Recalculated = { newCentral: "", budget: "", outcome: "not_yet", negotiated: "" };

const THAI_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];

/** "2568-09-26" → "26 กันยายน 2568" */
function thaiDate(be: string): string {
  const [year = "", month = "", day = ""] = be.split("-");
  return `${Number.parseInt(day, 10)} ${THAI_MONTHS[Number.parseInt(month, 10) - 1] ?? ""} ${year}`;
}

const SOURCE_LINE = `หนังสือ ${w651Source.documentNumber} ลงวันที่ ${thaiDate(w651Source.documentDateBE)}`;

/** ส่วนต่างพร้อมเครื่องหมาย ใช้เครื่องหมายลบจริง (U+2212) แบบเดียวกับไฟล์ Excel ที่ส่งออก */
const signedBaht = (satang: bigint) => formatBaht(satang).replace(/^-/, "−");

const newId = () => crypto.randomUUID();

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** รอฟอนต์ TH Sarabun New ให้พร้อมก่อน ไม่งั้นหน้าแรกของกระดาษพิมพ์ด้วยฟอนต์สำรอง (แบบ work-plan-document) */
const printDocument = () => void document.fonts.ready.then(() => window.print());

const blankRow = (kind: DraftRow["kind"]): DraftRow => ({
  id: newId(),
  kind,
  no: "",
  title: "",
  unit: "",
  quantity: "",
  cost: "",
  factor: "",
  central: "",
  special: false
});

const KIND_LABEL: Record<DraftRow["kind"], string> = {
  group: "กลุ่ม",
  subgroup: "กลุ่มย่อย",
  heading: "หัวข้อ",
  item: "รายการ"
};

const DECIMALS: Record<InputIssue["field"], number> = { quantity: 3, factor: 4, cost: 2, central: 2 };

function issueText(issue: InputIssue): string {
  switch (issue.code) {
    case "required":
      return issue.field === "central" ? "กรอกราคากลาง หรือกรอกค่างานต้นทุนกับ Factor" : "กรอกจำนวน";
    case "not_a_number":
      return "ต้องเป็นตัวเลข";
    case "not_positive":
      return "ต้องมากกว่าศูนย์";
    case "too_many_decimals":
      return `ทศนิยมไม่เกิน ${DECIMALS[issue.field]} ตำแหน่ง`;
    case "too_large":
      return "ตัวเลขใหญ่เกินกว่าที่รับได้";
    case "factor_required_with_cost":
      return "มีค่างานต้นทุนแล้ว ต้องกรอก Factor ด้วย";
    case "central_differs_from_cost_times_factor":
      return `ราคากลางที่กรอก ต่างจากค่างานต้นทุน × Factor ซึ่งได้ ${formatBaht(issue.computedSatang ?? 0n)} ระบบใช้ค่าที่กรอก`;
  }
}

const COMPARISON_WORD: Record<Comparison, string> = { below: "ต่ำกว่า", equal: "เท่ากับ", above: "สูงกว่า" };

function verdictText(verdict: RecalculatedVerdict): string {
  switch (verdict.kind) {
    case "invalid":
      return verdict.reason === "amount_not_positive"
        ? "กรอกจำนวนเงินให้ครบและมากกว่าศูนย์"
        : "ราคาหลังต่อรองต้องต่ำกว่าราคาที่เสนอเดิม";
    case "reduce_and_sign":
      return verdict.clause === "1.2.4 (1)"
        ? "ข้อ 1.2.4 (1): ราคาของผู้ชนะต่ำกว่าราคากลางที่คำนวณใหม่และต่ำกว่าวงเงินที่จะจ้าง ให้ปรับลดราคาตามข้อ 1.2.2 แล้วแจ้งมาลงนามตามข้อ 1.2.3"
        : `ข้อ 1.2.4 (2.1): ยอมลดต่ำกว่าราคากลางที่คำนวณใหม่และต่ำกว่าวงเงินที่จะจ้าง ให้ดำเนินการตามข้อ 1.2.2 และข้อ 1.2.3 โดยใช้ราคา ${formatBaht(verdict.priceToUseSatang)} บาทเป็นราคาที่เสนอ`;
    case "negotiate":
      return "ข้อ 1.2.4 (2): ราคาของผู้ชนะสูงกว่าราคากลางที่คำนวณใหม่และสูงกว่าวงเงินที่จะจ้าง ให้คณะกรรมการต่อรองราคา แล้วเลือกผลการต่อรองด้านล่าง";
    case "sign_without_reduction":
      return "ข้อ 1.2.4 (2.2): ยอมลดเท่ากับราคากลางและวงเงินที่จะจ้าง ให้ดำเนินการตามข้อ 1.2.3 (ลงนาม)";
    case "cancel":
      return `ข้อ 1.2.4 (2.3): ${verdict.because === "refused" ? "ไม่ยอมลดราคา" : "ลดแล้วยังสูงกว่าวงเงินที่จะจ้าง"} ให้ยกเลิกการจัดซื้อจัดจ้างครั้งนั้น`;
    case "not_specified":
      return `หนังสือ ว 651 ไม่ได้กำหนดกรณีนี้ (ราคา${COMPARISON_WORD[verdict.versusCentral]}ราคากลางที่คำนวณใหม่ และ${COMPARISON_WORD[verdict.versusBudget]}วงเงินที่จะจ้าง) โปรดปรึกษาเจ้าหน้าที่พัสดุ`;
  }
}

const SKIP_REASON: Record<"blank" | "subtotal" | "unreadable", string> = {
  blank: "แถวว่างหรือหัวตาราง",
  subtotal: "แถวรวม",
  unreadable: "อ่านไม่ออก"
};

/**
 * ชั้นนอกอ่านงานที่ค้างอยู่ในเบราว์เซอร์ แล้วส่งให้ชั้นในเป็นค่าตั้งต้น — แบบแผนเดียวกับ
 * `WorkPlanWorkspace` · `useSyncExternalStore` วาดรอบแรกด้วยสแนปช็อตฝั่งเซิร์ฟเวอร์ (ว่าง)
 * แล้วสลับเป็นของจริง ส่วน `key` ทำให้ชั้นในเกิดใหม่พร้อมค่าตั้งต้นชุดใหม่เมื่อของจริงมาถึง
 *
 * ตัวอย่างจากหนังสือ (`example`) มีผลเฉพาะเมื่อเบราว์เซอร์ยังไม่มีงานค้าง งานของผู้ใช้ชนะเสมอ
 */
export function BoqReductionWorkspace({ example, sampleOne }: { example: BoqReductionExample | null; sampleOne: BoqReductionExample }) {
  const raw = useSyncExternalStore(subscribeBoqReductionStore, getBoqReductionRaw, getBoqReductionServerRaw);
  const restored = useMemo(() => parseBoqReduction(raw === "" ? null : raw), [raw]);
  return <BoqReductionBoard key={restored ? "restored" : "fresh"} restored={restored} example={example} sampleOne={sampleOne} />;
}

function snapshotFromExample(example: BoqReductionExample): BoqReductionSnapshot {
  return {
    project: EMPTY_PROJECT,
    bid: example.bid,
    southernBorder: false,
    receiverRowId: null,
    rows: example.rows,
    recalculated: EMPTY_RECALCULATED
  };
}

function BoqReductionBoard({
  restored,
  example,
  sampleOne
}: {
  restored: BoqReductionSnapshot | null;
  example: BoqReductionExample | null;
  sampleOne: BoqReductionExample;
}) {
  const [initial] = useState<BoqReductionSnapshot | null>(() => restored ?? (example ? snapshotFromExample(example) : null));
  /** กระดานที่มาจากลิงก์ตัวอย่างโดยผู้ใช้ยังไม่แก้ ห้ามเขียนลงที่เก็บ — เทียบด้วยข้อมูล ไม่ใช่ตัวนับรอบ */
  const [exampleRaw] = useState<string | null>(() => (!restored && example ? serialiseBoqReduction(snapshotFromExample(example)) : null));

  const [project, setProject] = useState<Project>(() => initial?.project ?? EMPTY_PROJECT);
  const [bid, setBid] = useState(() => initial?.bid ?? "");
  const [southernBorder, setSouthernBorder] = useState(() => initial?.southernBorder ?? false);
  const [receiverRowId, setReceiverRowId] = useState<string | null>(() => initial?.receiverRowId ?? null);
  const [rows, setRows] = useState<DraftRow[]>(() => initial?.rows ?? []);
  const [recalculated, setRecalculated] = useState<Recalculated>(() => initial?.recalculated ?? EMPTY_RECALCULATED);
  const [receiverReset, setReceiverReset] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteMessage, setPasteMessage] = useState<string | null>(null);
  const saveFailed = useSyncExternalStore(subscribeBoqReductionStore, getBoqSaveFailed, () => false);

  useEffect(() => {
    const snapshot: BoqReductionSnapshot = { project, bid, southernBorder, receiverRowId, rows, recalculated };
    if (exampleRaw !== null && serialiseBoqReduction(snapshot) === exampleRaw) return;
    /**
     * กระดานเปล่าห้ามเขียนทับงานที่ค้างอยู่ — กติกาของข้อมูลแบบเดียวกับ work-plan กันทั้งโหมดตรวจสอบ
     * ของ React ที่เรียก effect สองรอบ และแท็บที่สองที่ยังว่างไปลบงานของอีกแท็บ
     */
    const boardIsEmpty = rows.length === 0 && bid.trim() === "" && project.name.trim() === "";
    if (boardIsEmpty && getBoqReductionRaw() !== "") return;
    saveBoqReduction(snapshot);
  }, [project, bid, southernBorder, receiverRowId, rows, recalculated, exampleRaw]);

  // ---- คำนวณ ---------------------------------------------------------------

  const converted = useMemo(() => toW651Rows(rows), [rows]);
  const issuesByCell = useMemo(() => {
    const map = new Map<string, InputIssue[]>();
    for (const issue of converted.issues) {
      const key = `${issue.rowId}:${issue.field}`;
      map.set(key, [...(map.get(key) ?? []), issue]);
    }
    return map;
  }, [converted.issues]);
  const errorCount = converted.issues.filter((issue) => issue.severity === "error").length;
  const itemCount = rows.filter((row) => row.kind === "item").length;

  const bidParsed = parseBaht(bid);
  const bidSatang = bidParsed.ok && bidParsed.satang > 0n ? bidParsed.satang : null;
  const budgetParsed = parseBaht(project.budget);

  /** แถวรับส่วนต่างที่ผู้ใช้เลือก ใช้ได้เมื่อยังเป็นรายการที่ไม่ใช่ค่าใช้จ่ายพิเศษ ไม่งั้นกลับไปค่าเริ่มต้น */
  const chosenReceiver = rows.find((row) => row.id === receiverRowId);
  const receiverStillValid = chosenReceiver !== undefined && chosenReceiver.kind === "item" && !chosenReceiver.special;
  const effectiveReceiver = receiverStillValid ? receiverRowId : null;

  const outcome = useMemo(() => {
    if (itemCount === 0 || errorCount > 0 || bidSatang === null) return null;
    return reduceBoq({ rows: converted.rows, bidSatang, southernBorder, receiverRowId: effectiveReceiver });
  }, [itemCount, errorCount, bidSatang, converted.rows, southernBorder, effectiveReceiver]);
  const result = outcome?.ok ? outcome.result : null;

  const checkedReceiver = effectiveReceiver ?? (result?.receiverIsDefault ? result.receiverRowId : null);

  // ---- แก้แถว ---------------------------------------------------------------

  const releaseReceiver = (id: string) => {
    if (id !== receiverRowId) return;
    setReceiverRowId(null);
    setReceiverReset(true);
  };

  const updateRow = (id: string, patch: Partial<DraftRow>) => {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
    if (patch.special === true || (patch.kind !== undefined && patch.kind !== "item")) releaseReceiver(id);
  };

  const removeRow = (id: string) => {
    setRows((current) => current.filter((row) => row.id !== id));
    releaseReceiver(id);
  };

  const addRow = (kind: DraftRow["kind"]) => setRows((current) => (current.length >= MAX_ROWS ? current : [...current, blankRow(kind)]));

  const chooseReceiver = (id: string) => {
    setReceiverRowId(id);
    setReceiverReset(false);
  };

  const confirmReplace = (question: string) => rows.length === 0 || window.confirm(question);

  const loadSample = () => {
    if (!confirmReplace("แทนที่รายการทั้งหมดด้วยตัวอย่างที่ 1 จากหนังสือ?")) return;
    setRows(sampleOne.rows.map((row) => ({ ...row })));
    setBid(sampleOne.bid);
    setReceiverRowId(null);
    setReceiverReset(false);
  };

  const clearAll = () => {
    if (!confirmReplace("ล้างงานทั้งหมดในหน้านี้? งานที่เก็บไว้ในเบราว์เซอร์จะถูกลบด้วย")) return;
    clearBoqReduction();
    setProject(EMPTY_PROJECT);
    setBid("");
    setSouthernBorder(false);
    setReceiverRowId(null);
    setReceiverReset(false);
    setRows([]);
    setRecalculated(EMPTY_RECALCULATED);
  };

  // ---- วางจาก Excel ---------------------------------------------------------

  const pastePreview = useMemo(() => (pasteText.trim() === "" ? null : parseBoqPaste(pasteText, () => "preview")), [pasteText]);

  const importPaste = (mode: "append" | "replace") => {
    const parsed = parseBoqPaste(pasteText, newId);
    if (!parsed.ok) return;
    const base = mode === "append" ? rows.length : 0;
    if (base + parsed.rows.length > MAX_ROWS) {
      setPasteMessage(`รวมแล้วเกิน ${MAX_ROWS.toLocaleString("th-TH")} แถว ซึ่งเป็นจำนวนสูงสุดที่เก็บได้`);
      return;
    }
    if (mode === "replace") {
      if (!confirmReplace("แทนที่รายการทั้งหมดด้วยข้อความที่วาง?")) return;
      setRows(parsed.rows);
      setReceiverRowId(null);
      setReceiverReset(false);
    } else {
      setRows((current) => [...current, ...parsed.rows]);
    }
    setPasteText("");
    setPasteMessage(`นำเข้า ${parsed.counts.items.toLocaleString("th-TH")} รายการ ${parsed.counts.headings.toLocaleString("th-TH")} หัวข้อ แล้ว`);
    setPasteOpen(false);
  };

  // ---- ข้อความเมื่อคำนวณไม่ได้ ---------------------------------------------

  const titleOf = (rowId: string) => {
    const row = rows.find((one) => one.id === rowId);
    return row ? [row.no, row.title].filter(Boolean).join(" ") || "ไม่มีชื่อ" : "ไม่มีชื่อ";
  };

  const rejectionText = (rejection: ReductionRejection): string => {
    switch (rejection.reason) {
      case "no_items":
        return "ยังไม่มีรายการ เพิ่มรายการหรือวางจาก Excel ก่อน";
      case "bid_not_positive":
        return "กรอกราคาที่ผู้ชนะเสนอเป็นตัวเลขมากกว่าศูนย์ ทศนิยมไม่เกิน 2 ตำแหน่ง";
      case "quantity_not_positive":
        return `จำนวนของรายการ "${titleOf(rejection.rowId)}" ต้องมากกว่าศูนย์`;
      case "central_not_positive":
        return `ราคากลางของรายการ "${titleOf(rejection.rowId)}" ต้องมากกว่าศูนย์`;
      case "no_adjustable_amount":
        return "ทุกรายการถูกติ๊กเป็นค่าใช้จ่ายพิเศษ จึงไม่มีรายการให้ปรับลด";
      case "bid_not_above_special": {
        const special = converted.rows.reduce(
          (sum, row) => (row.kind === "item" && row.special ? sum + (southernBorder ? withSouthernUplift(row.centralSatang) : row.centralSatang) : sum),
          0n
        );
        return `ราคาที่เสนอไม่มากกว่าค่าใช้จ่ายพิเศษรวม ${formatBaht(special)} บาท ตรวจราคาที่เสนอหรือรายการที่ติ๊กเป็นค่าใช้จ่ายพิเศษ`;
      }
      case "bid_not_below_central":
        return "ราคาที่เสนอไม่ต่ำกว่าราคากลาง จึงไม่มีส่วนที่ต้องปรับลดตามข้อ 1.2.2 ถ้าราคากลางคลาดเคลื่อนจากแบบ ให้ดูส่วนข้อ 1.2.4 ด้านล่าง";
      case "receiver_not_eligible":
        return "เลือกรายการที่จะรับส่วนต่างใหม่";
      case "receiver_would_not_be_positive":
        // ข้อความในแผนต้องการตัวเลขส่วนต่าง แต่เหตุผลที่โมดูลคำนวณคืนมามีแค่ยอดหลังรับ
        // จึงแสดงยอดนั้นแทน ไม่คิดส่วนต่างซ้ำในหน้าจอ
        return `รายการ "${titleOf(rejection.rowId)}" รับส่วนต่างแล้วจะเหลือ ${signedBaht(rejection.wouldBeSatang)} บาท ซึ่งไม่ถึงศูนย์ เลือกรายการอื่นที่ราคาสูงกว่านี้`;
    }
  };

  const blockers: string[] = [];
  if (itemCount === 0) blockers.push("ยังไม่มีรายการ เพิ่มรายการหรือวางจาก Excel ก่อน");
  else if (errorCount > 0) blockers.push(`มีช่องที่ต้องแก้ในตารางรายการ ${errorCount.toLocaleString("th-TH")} ช่อง ระบบยังไม่คำนวณจนกว่าจะแก้ครบ`);
  if (itemCount > 0 && bidSatang === null) blockers.push("กรอกราคาที่ผู้ชนะเสนอเป็นตัวเลขมากกว่าศูนย์ ทศนิยมไม่เกิน 2 ตำแหน่ง");
  if (outcome && !outcome.ok) for (const rejection of outcome.rejections) blockers.push(rejectionText(rejection));

  const receiverLine = result?.lines.find((line) => line.kind === "item" && line.id === result.receiverRowId);

  // ---- เอกสารและไฟล์ ----------------------------------------------------------

  const documentProject = {
    name: project.name,
    agency: project.agency,
    contractor: project.contractor,
    budgetSatang: budgetParsed.ok ? budgetParsed.satang : null
  };

  const exportExcel = (ready: ReductionResult) => {
    const bytes = buildXlsx(buildReductionSheet(ready, documentProject, w651Source));
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: XLSX_TYPE }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "boq-reduction-w651.xlsx";
    document.body.append(link);
    link.click();
    link.remove();
    // คืนหน่วยความจำหลังเบราว์เซอร์เริ่มดาวน์โหลดแล้ว
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const outputActions = (ready: ReductionResult) => (
    <div className="work-plan__row-actions">
      <Button tone="primary" type="button" onClick={printDocument}>พิมพ์ A4</Button>
      <Button tone="quiet" type="button" onClick={() => exportExcel(ready)}>ส่งออก Excel</Button>
    </div>
  );

  // ---- ข้อ 1.2.4 ------------------------------------------------------------

  const tableCentralTotal = converted.rows.reduce(
    (sum, row) => (row.kind === "item" ? sum + (southernBorder ? withSouthernUplift(row.centralSatang) : row.centralSatang) : sum),
    0n
  );
  const verdict = useMemo((): RecalculatedVerdict | "incomplete" | null => {
    const { newCentral, budget, outcome: negotiationOutcome, negotiated } = recalculated;
    if (newCentral.trim() === "" && budget.trim() === "") return null;
    const central = parseBaht(newCentral);
    const budgetAmount = parseBaht(budget);
    if (!central.ok || !budgetAmount.ok || bidSatang === null) return { kind: "invalid", reason: "amount_not_positive" };
    let negotiation: Negotiation = { outcome: negotiationOutcome === "refused" ? "refused" : "not_yet" };
    if (negotiationOutcome === "reduced") {
      const price = parseBaht(negotiated);
      if (!price.ok) return "incomplete";
      negotiation = { outcome: "reduced", negotiatedSatang: price.satang };
    }
    return classifyRecalculatedCase({
      winnerBidSatang: bidSatang,
      newCentralSatang: central.satang,
      budgetSatang: budgetAmount.satang,
      negotiation
    });
  }, [recalculated, bidSatang]);
  const recalculatedCentral = parseBaht(recalculated.newCentral);
  const recalculatedBudget = parseBaht(recalculated.budget);
  const needsNegotiation =
    bidSatang !== null &&
    recalculatedCentral.ok &&
    recalculatedBudget.ok &&
    bidSatang > recalculatedCentral.satang &&
    bidSatang > recalculatedBudget.satang;

  // ---- หน้าจอ ---------------------------------------------------------------

  return (
    <section className="boq-reduction">
      <div className="container">
        <div className="boq-reduction__screen">
          <div className="workspace-panel">
            <div className="workspace-callout">
              <div>
                <strong>คำนวณตาม{SOURCE_LINE} โปรดตรวจสอบกับเจ้าหน้าที่พัสดุก่อนนำไปใช้</strong>
                <p>
                  <a href={w651Source.url} target="_blank" rel="noopener noreferrer">เปิดหนังสือต้นฉบับ</a>
                  {" · "}งานที่กรอกเก็บอยู่ในเบราว์เซอร์ของเครื่องนี้เท่านั้น ไม่ได้ส่งขึ้นเซิร์ฟเวอร์
                </p>
              </div>
            </div>
            {saveFailed ? (
              <p className="form-error">เบราว์เซอร์นี้เก็บงานไม่ได้ ปิดหน้าแล้วงานจะหาย ให้ส่งออก Excel ไว้ก่อน</p>
            ) : null}
          </div>

          <Panel eyebrow="ข้อมูลโครงการ" title="โครงการและราคาที่เสนอ">
            <div className="quote-form work-plan__form">
              <label>
                ชื่อโครงการ
                <input value={project.name} onChange={(event) => setProject({ ...project, name: event.target.value })} />
              </label>
              <label>
                หน่วยงานเจ้าของโครงการ
                <input value={project.agency} onChange={(event) => setProject({ ...project, agency: event.target.value })} />
              </label>
              <label>
                ชื่อผู้รับจ้าง
                <input value={project.contractor} onChange={(event) => setProject({ ...project, contractor: event.target.value })} />
              </label>
              <label>
                วงเงินงบประมาณ (บาท)
                <input
                  value={project.budget}
                  inputMode="decimal"
                  onChange={(event) => setProject({ ...project, budget: event.target.value })}
                  aria-invalid={project.budget.trim() !== "" && !budgetParsed.ok ? true : undefined}
                />
                {project.budget.trim() !== "" && !budgetParsed.ok ? (
                  <small className="form-error">กรอกเป็นตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง</small>
                ) : null}
              </label>
              <label>
                ราคาที่ผู้ชนะเสนอ (บาท)
                <input
                  value={bid}
                  inputMode="decimal"
                  required
                  onChange={(event) => setBid(event.target.value)}
                  aria-invalid={bid.trim() !== "" && bidSatang === null ? true : undefined}
                />
                {bid.trim() !== "" && bidSatang === null ? (
                  <small className="form-error">กรอกราคาที่ผู้ชนะเสนอเป็นตัวเลขมากกว่าศูนย์ ทศนิยมไม่เกิน 2 ตำแหน่ง</small>
                ) : null}
              </label>
              <label className="work-plan__form-wide boq-reduction__check">
                <input type="checkbox" checked={southernBorder} onChange={(event) => setSouthernBorder(event.target.checked)} />
                งานก่อสร้างใน 3 จังหวัดชายแดนภาคใต้ (ยะลา ปัตตานี นราธิวาส) — บวกราคากลางเพิ่มร้อยละ 5 ทุกรายการก่อนคำนวณ
              </label>
            </div>
            <p className="form-note">ชื่อโครงการ หน่วยงาน ผู้รับจ้าง และวงเงินงบประมาณ ไม่บังคับ ใช้พิมพ์บนเอกสารเท่านั้น</p>
          </Panel>

          <Panel eyebrow="แบบแสดงรายการ ปริมาณงาน และราคา" title="รายการใน BOQ">
            <div className="work-plan__row-actions">
              <Button tone="quiet" type="button" onClick={() => addRow("group")}>เพิ่มกลุ่ม</Button>
              <Button tone="quiet" type="button" onClick={() => addRow("subgroup")}>เพิ่มกลุ่มย่อย</Button>
              <Button tone="quiet" type="button" onClick={() => addRow("heading")}>เพิ่มหัวข้อ</Button>
              <Button tone="primary" type="button" onClick={() => addRow("item")}>เพิ่มรายการ</Button>
              <Button tone="quiet" type="button" onClick={() => setPasteOpen(true)}>วางจาก Excel</Button>
              <Button tone="quiet" type="button" onClick={loadSample}>ใส่ตัวอย่างที่ 1 จากหนังสือ</Button>
              <Button tone="quiet" type="button" onClick={clearAll}>ล้างทั้งหมด</Button>
            </div>

            <details className="boq-reduction__paste" open={pasteOpen} onToggle={(event) => setPasteOpen(event.currentTarget.open)}>
              <summary>วางตารางจาก Excel</summary>
              <p className="form-note">
                คัดลอกจาก Excel แล้ววางที่นี่ คอลัมน์ต้องเรียง: ลำดับ | รายการ | หน่วย | จำนวน | ค่างานต้นทุน | Factor F | ราคากลาง ·
                ถ้ามี 6 คอลัมน์ถือว่าไม่มีราคากลาง ถ้ามี 5 คอลัมน์ถือว่าคอลัมน์สุดท้ายคือราคากลาง ·
                แถวหัวกลุ่มและหัวข้อวางมาได้ แถว &quot;รวม&quot; จะถูกข้าม
              </p>
              <textarea
                value={pasteText}
                onChange={(event) => {
                  setPasteText(event.target.value);
                  setPasteMessage(null);
                }}
                aria-label="ข้อความที่คัดลอกจาก Excel"
              />
              {pastePreview && !pastePreview.ok ? (
                <p className="form-error">
                  {pastePreview.reason === "too_few_columns"
                    ? "ต้องมีอย่างน้อย 5 คอลัมน์ คั่นด้วย tab ตามที่คัดลอกจาก Excel"
                    : pastePreview.reason === "too_many_rows"
                      ? `เกิน ${MAX_ROWS.toLocaleString("th-TH")} แถว ซึ่งเป็นจำนวนสูงสุดที่เก็บได้`
                      : "ยังไม่มีข้อความ"}
                </p>
              ) : null}
              {pastePreview?.ok ? (
                <>
                  <p className="form-note">
                    พบ {pastePreview.counts.items.toLocaleString("th-TH")} รายการ {pastePreview.counts.headings.toLocaleString("th-TH")} หัวข้อ
                    ข้าม {pastePreview.counts.skipped.toLocaleString("th-TH")} แถว
                  </p>
                  {pastePreview.skipped.length > 0 ? (
                    <ul className="form-note">
                      {pastePreview.skipped.map((skip) => (
                        <li key={skip.line}>
                          บรรทัด {skip.line}: {SKIP_REASON[skip.reason]}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="work-plan__row-actions">
                    <Button tone="primary" type="button" onClick={() => importPaste("append")}>นำเข้าต่อท้าย</Button>
                    <Button tone="quiet" type="button" onClick={() => importPaste("replace")}>นำเข้าแทนที่ทั้งหมด</Button>
                  </div>
                </>
              ) : null}
            </details>
            {pasteMessage ? <p className="form-note">{pasteMessage}</p> : null}
            {receiverReset ? (
              <p className="form-note">รายการที่เลือกรับส่วนต่างถูกลบหรือไม่ใช่รายการที่รับได้แล้ว ระบบกลับไปใช้ค่าเริ่มต้น คือรายการที่ราคากลางสูงสุด</p>
            ) : null}

            {rows.length === 0 ? (
              <p className="form-note">ยังไม่มีรายการ เพิ่มรายการ วางจาก Excel หรือใส่ตัวอย่างที่ 1 จากหนังสือ</p>
            ) : (
              <div className="takeoff-table-wrap">
                <table className="takeoff-table boq-reduction__entry">
                  <thead>
                    <tr>
                      <th>ชนิดแถว</th>
                      <th>ลำดับ</th>
                      <th>รายการ</th>
                      <th>หน่วย</th>
                      <th className="number-cell">จำนวน</th>
                      <th className="number-cell">ค่างานต้นทุน</th>
                      <th className="number-cell">Factor F / VAT</th>
                      <th className="number-cell">
                        ราคากลาง
                        <small className="boq-reduction__hint">เว้นว่างเพื่อคิดจากค่างานต้นทุน × Factor</small>
                      </th>
                      <th>ค่าใช้จ่ายพิเศษ</th>
                      <th>รับส่วนต่าง</th>
                      <th>ลบ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <EntryRow
                        key={row.id}
                        row={row}
                        issues={(field) => issuesByCell.get(`${row.id}:${field}`) ?? []}
                        checked={checkedReceiver === row.id}
                        isDefault={receiverRowId === null && checkedReceiver === row.id}
                        onChange={(patch) => updateRow(row.id, patch)}
                        onReceiver={() => chooseReceiver(row.id)}
                        onRemove={() => removeRow(row.id)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel eyebrow="ตามข้อ 1.2.2 ของหนังสือ" title="ผลการปรับลด">
            {result ? (
              <>
                <ResultView result={result} receiverLabel={receiverLine && receiverLine.kind === "item" ? [receiverLine.no, receiverLine.title].filter(Boolean).join(" ") : ""} />
                {outputActions(result)}
              </>
            ) : (
              <ul className="boq-reduction__blockers">
                {blockers.map((text) => (
                  <li key={text} className="form-error">{text}</li>
                ))}
              </ul>
            )}
          </Panel>

          <div className="workspace-panel">
            <details className="boq-reduction__recalculated">
              <summary>BOQ คลาดเคลื่อนจากแบบ ต้องคำนวณราคากลางใหม่ (ข้อ 1.2.4)</summary>
              <p className="form-note">ส่วนนี้ให้คำวินิจฉัยตามข้อ 1.2.4 อย่างเดียว ไม่เปลี่ยนการคำนวณในผลการปรับลดด้านบน</p>
              <div className="quote-form work-plan__form">
                <label>
                  ราคากลางที่คำนวณใหม่ (บาท)
                  <input
                    value={recalculated.newCentral}
                    inputMode="decimal"
                    onChange={(event) => setRecalculated({ ...recalculated, newCentral: event.target.value })}
                  />
                </label>
                <label>
                  วงเงินที่จะจ้าง (บาท)
                  <input
                    value={recalculated.budget}
                    inputMode="decimal"
                    onChange={(event) => setRecalculated({ ...recalculated, budget: event.target.value })}
                  />
                </label>
                <label>
                  ราคาของผู้ชนะ (บาท)
                  <input value={bidSatang === null ? "" : formatBaht(bidSatang)} readOnly />
                </label>
              </div>
              {needsNegotiation ? (
                <fieldset className="quote-form boq-reduction__negotiation">
                  <legend>ผลการต่อรองราคา</legend>
                  {(
                    [
                      ["not_yet", "ยังไม่ได้ต่อรอง"],
                      ["reduced", "ยอมลดราคา"],
                      ["refused", "ไม่ยอมลด"]
                    ] as const satisfies readonly (readonly [RecalculatedOutcome, string])[]
                  ).map(([value, label]) => (
                    <label key={value} className="boq-reduction__check">
                      <input
                        type="radio"
                        name="boq-negotiation"
                        checked={recalculated.outcome === value}
                        onChange={() => setRecalculated({ ...recalculated, outcome: value })}
                      />
                      {label}
                    </label>
                  ))}
                  {recalculated.outcome === "reduced" ? (
                    <label>
                      ยอมลดเหลือ (บาท)
                      <input
                        value={recalculated.negotiated}
                        inputMode="decimal"
                        onChange={(event) => setRecalculated({ ...recalculated, negotiated: event.target.value })}
                      />
                    </label>
                  ) : null}
                </fieldset>
              ) : null}
              {verdict === "incomplete" ? (
                <p className="form-note">กรอกราคาที่ยอมลดเหลือ เป็นตัวเลขทศนิยมไม่เกิน 2 ตำแหน่ง</p>
              ) : verdict ? (
                <p className={`boq-reduction__verdict${verdict.kind === "not_specified" ? " boq-reduction__verdict--attention" : ""}`}>
                  {verdictText(verdict)} โปรดตรวจสอบกับเจ้าหน้าที่พัสดุ
                </p>
              ) : null}
              {recalculatedCentral.ok && itemCount > 0 && tableCentralTotal !== recalculatedCentral.satang ? (
                <p className="form-note">
                  ราคากลางรวมในตารางรายการคือ {formatBaht(tableCentralTotal)} ไม่เท่าราคากลางใหม่ที่กรอก
                  ถ้าจะปรับลดตามข้อ 1.2.2 ตารางรายการต้องเป็นราคากลางที่คำนวณใหม่แล้ว
                </p>
              ) : null}
            </details>
          </div>

          <p className="work-plan__disclaimer">
            ที่มา: {SOURCE_LINE} เรื่อง {w651Source.subject} ออกโดย{w651Source.issuer} ·
            ยังไม่มีผู้มีคุณวุฒิรับรองการถอดหนังสือฉบับนี้
          </p>
        </div>

        {result ? (
          <>
            <div className="boq-sheet-intro">
              <h2>เอกสารแนบท้ายสัญญา (ตัวอย่างก่อนพิมพ์)</h2>
              <p>
                ตามสิ่งที่ส่งมาด้วย 2 ของหนังสือ ว 651 กระดาษมีเฉพาะราคาที่ปรับลดและราคาต่อหน่วย
                คำนวณตามหนังสือ ว 651 โปรดตรวจสอบกับเจ้าหน้าที่พัสดุก่อนนำไปใช้
              </p>
              {outputActions(result)}
            </div>
            <BoqReductionDocument result={result} project={documentProject} />
          </>
        ) : null}
      </div>
    </section>
  );
}

function Panel({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return (
    <div className="workspace-panel">
      <div className="workspace-panel__title">
        <div>
          <p className="eyebrow">{eyebrow}</p>
          <h2>{title}</h2>
        </div>
      </div>
      {children}
    </div>
  );
}

function CellIssues({ issues }: { issues: readonly InputIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <>
      {issues.map((issue) => (
        <small key={issue.code} className={issue.severity === "error" ? "form-error" : "form-note"}>
          {issueText(issue)}
        </small>
      ))}
    </>
  );
}

function EntryRow({
  row,
  issues,
  checked,
  isDefault,
  onChange,
  onReceiver,
  onRemove
}: {
  row: DraftRow;
  issues: (field: InputIssue["field"]) => readonly InputIssue[];
  checked: boolean;
  isDefault: boolean;
  onChange: (patch: Partial<DraftRow>) => void;
  onReceiver: () => void;
  onRemove: () => void;
}) {
  const kindCell = (
    <td>
      <select
        className="work-plan__cell"
        value={row.kind}
        onChange={(event) => onChange({ kind: event.target.value as DraftRow["kind"] })}
        aria-label="ชนิดแถว"
      >
        {(Object.keys(KIND_LABEL) as DraftRow["kind"][]).map((kind) => (
          <option key={kind} value={kind}>{KIND_LABEL[kind]}</option>
        ))}
      </select>
    </td>
  );
  const noCell = (
    <td>
      <input className="work-plan__cell work-plan__cell--tiny" value={row.no} onChange={(event) => onChange({ no: event.target.value })} aria-label="ลำดับ" />
    </td>
  );
  const removeCell = (
    <td>
      <Button tone="quiet" type="button" onClick={onRemove}>ลบ</Button>
    </td>
  );

  if (row.kind !== "item") {
    return (
      <tr className={`boq-reduction__row--${row.kind}`}>
        {kindCell}
        {noCell}
        <td colSpan={8}>
          <input className="work-plan__cell" value={row.title} onChange={(event) => onChange({ title: event.target.value })} aria-label="ชื่อ" />
        </td>
        {removeCell}
      </tr>
    );
  }

  const cost = parseBaht(row.cost);
  const factor = parseFactor(row.factor);
  const computed = cost.ok && factor.ok ? formatBaht(centralFromCost(cost.satang, factor.tenThousandths)) : "";
  const moneyClass = "work-plan__cell work-plan__cell--number work-plan__cell--money";
  const invalid = (field: InputIssue["field"]) => (issues(field).some((issue) => issue.severity === "error") ? true : undefined);

  return (
    <tr>
      {kindCell}
      {noCell}
      <td>
        <input className="work-plan__cell" value={row.title} onChange={(event) => onChange({ title: event.target.value })} aria-label="รายการ" />
      </td>
      <td>
        <input className="work-plan__cell work-plan__cell--tiny" value={row.unit} onChange={(event) => onChange({ unit: event.target.value })} aria-label="หน่วย" />
      </td>
      <td className="number-cell">
        <input
          className="work-plan__cell work-plan__cell--number"
          value={row.quantity}
          inputMode="decimal"
          onChange={(event) => onChange({ quantity: event.target.value })}
          aria-label="จำนวน"
          aria-invalid={invalid("quantity")}
        />
        <CellIssues issues={issues("quantity")} />
      </td>
      <td className="number-cell">
        <input
          className={moneyClass}
          value={row.cost}
          inputMode="decimal"
          onChange={(event) => onChange({ cost: event.target.value })}
          aria-label="ค่างานต้นทุน"
          aria-invalid={invalid("cost")}
        />
        <CellIssues issues={issues("cost")} />
      </td>
      <td className="number-cell">
        <input
          className="work-plan__cell work-plan__cell--number"
          value={row.factor}
          inputMode="decimal"
          onChange={(event) => onChange({ factor: event.target.value })}
          aria-label="Factor F / VAT"
          aria-invalid={invalid("factor")}
        />
        <CellIssues issues={issues("factor")} />
      </td>
      <td className="number-cell">
        <input
          className={moneyClass}
          value={row.central}
          inputMode="decimal"
          placeholder={computed}
          onChange={(event) => onChange({ central: event.target.value })}
          aria-label="ราคากลาง"
          aria-invalid={invalid("central")}
        />
        <CellIssues issues={issues("central")} />
      </td>
      <td>
        <input type="checkbox" checked={row.special} onChange={(event) => onChange({ special: event.target.checked })} aria-label="ค่าใช้จ่ายพิเศษ" />
      </td>
      <td>
        <label className="boq-reduction__check">
          <input type="radio" name="boq-receiver" checked={checked} disabled={row.special} onChange={onReceiver} aria-label="รับส่วนต่าง" />
          {isDefault ? <small>(ค่าเริ่มต้น: ราคากลางสูงสุด)</small> : null}
        </label>
      </td>
      {removeCell}
    </tr>
  );
}

function ResultView({ result, receiverLabel }: { result: ReductionResult; receiverLabel: string }) {
  const southern = result.southernBorder;
  const { rate } = result;
  return (
    <>
      <dl className="work-plan__readout">
        <div>
          <dt>{southern ? "ราคากลาง (บวกเพิ่มร้อยละ 5)" : "ราคากลาง"}</dt>
          <dd>{formatBaht(result.centralTotalSatang)}</dd>
        </div>
        <div>
          <dt>หัก ค่าใช้จ่ายพิเศษตามข้อกำหนด</dt>
          <dd>{formatBaht(result.specialTotalSatang)}</dd>
        </div>
        <div>
          <dt>(1) ราคากลางหักค่าใช้จ่ายพิเศษ</dt>
          <dd>{formatBaht(rate.netCentralSatang)}</dd>
        </div>
        <div>
          <dt>(2) ราคาที่เสนอหักค่าใช้จ่ายพิเศษ</dt>
          <dd>{formatBaht(rate.netBidSatang)}</dd>
        </div>
        <div>
          <dt>(3) ผลต่าง (1) − (2)</dt>
          <dd>{formatBaht(rate.differenceSatang)}</dd>
        </div>
        <div>
          <dt>คิดเป็นร้อยละ (ตัดทศนิยมเหลือ 2 ตำแหน่ง)</dt>
          <dd>{formatPercentBp(rate.percentBp)}</dd>
        </div>
        <div>
          <dt>ตัวคูณ</dt>
          <dd>{formatMultiplierBp(rate.multiplierBp)}</dd>
        </div>
      </dl>
      <p className="form-note boq-reduction__receiver">
        ส่วนต่างจากการตัดเศษ {signedBaht(result.deltaSatang)} บาท ปรับที่รายการ {receiverLabel} (*)
      </p>

      <div className="takeoff-table-wrap">
        <table className="takeoff-table boq-reduction__result">
          <thead>
            <tr>
              <th>ลำดับที่</th>
              <th>รายการ</th>
              <th>หน่วย</th>
              <th className="number-cell">จำนวน</th>
              <th className="number-cell">ราคากลาง</th>
              {southern ? <th className="number-cell">ราคากลางบวกเพิ่มร้อยละ 5</th> : null}
              <th className="number-cell">ราคาที่ปรับลด</th>
              <th className="number-cell">ราคาต่อหน่วย</th>
            </tr>
          </thead>
          <tbody>
            {result.lines.map((line) => {
              if (line.kind === "item") {
                const isReceiver = line.id === result.receiverRowId;
                return (
                  <tr key={line.id} className={isReceiver ? "boq-reduction__receiver" : undefined}>
                    <td>{line.no}</td>
                    <td>
                      {line.title}
                      {isReceiver ? " (*)" : null}
                      {line.special ? (
                        <>
                          {" "}
                          <span className="status-chip">ค่าใช้จ่ายพิเศษ ไม่ปรับลด</span>
                        </>
                      ) : null}
                    </td>
                    <td>{line.unit}</td>
                    <td className="number-cell">{formatQuantityMilli(line.quantityMilli)}</td>
                    <td className="number-cell">{formatBaht(line.baseCentralSatang)}</td>
                    {southern ? <td className="number-cell">{formatBaht(line.centralSatang)}</td> : null}
                    <td className="number-cell">{formatBaht(line.reducedSatang)}</td>
                    <td className="number-cell">{formatBaht(line.unitPriceSatang)}</td>
                  </tr>
                );
              }
              if (line.kind === "subtotal") {
                return (
                  <tr key={`subtotal-${line.ofId}`} className="boq-reduction__row--subtotal">
                    <td />
                    <td colSpan={3}>รวม{line.title}</td>
                    <td className="number-cell">{formatBaht(line.baseCentralSatang)}</td>
                    {southern ? <td className="number-cell">{formatBaht(line.centralSatang)}</td> : null}
                    <td className="number-cell">{formatBaht(line.reducedSatang)}</td>
                    <td />
                  </tr>
                );
              }
              return (
                <tr key={line.id} className={`boq-reduction__row--${line.kind}`}>
                  <td>{line.no}</td>
                  <td colSpan={southern ? 7 : 6}>{line.title}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="boq-reduction__row--subtotal">
              <td />
              <td colSpan={3}>วงเงินรวม</td>
              <td className="number-cell">{formatBaht(result.baseCentralTotalSatang)}</td>
              {southern ? <td className="number-cell">{formatBaht(result.centralTotalSatang)}</td> : null}
              <td className="number-cell">{formatBaht(result.reducedTotalSatang)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="form-note">(*) {w651Quotes.difference_note}</p>
      <p className="form-note">
        ราคาต่อหน่วยคือราคาที่ปรับลดหารจำนวนแล้วตัดทศนิยม คูณกลับอาจไม่เท่าราคาที่ปรับลด ตัวเลขทางการคือราคาที่ปรับลด
      </p>
    </>
  );
}
