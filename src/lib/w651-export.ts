import { formatBaht } from "./thai-baht";
import {
  FACTOR_SCALE,
  QUANTITY_SCALE,
  formatMultiplierBp,
  formatPercentBp,
  w651Quotes,
  type ReductionResult,
  type w651Source
} from "./w651-reduction";
import type { XlsxCell, XlsxSheet } from "./xlsx-writer";

/**
 * แผ่นงาน Excel ของผลการปรับลดราคา เรียงตามสิ่งที่ส่งมาด้วย 1 ของหนังสือ ว 651
 *
 * ทุกค่าตัวเลขแปลงจาก bigint เป็นสตริงทศนิยมตรง ไม่ผ่าน `Number()` ตัวเลขในไฟล์จึงเท่ากับบนจอทุกสตางค์
 * ราคากลางรายแถวอยู่ในไฟล์นี้ครบ ต่างจากเอกสารพิมพ์แนบท้ายสัญญาซึ่งมีแต่ราคาที่ปรับลด
 */

export type ExportProject = { name: string; agency: string; contractor: string; budgetSatang: bigint | null };

const SHEET_NAME = "ปรับลดราคา ว 651";
const DISCLAIMER = "คำนวณตามหนังสือ ว 651 โปรดตรวจสอบกับเจ้าหน้าที่พัสดุ";
const THAI_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];

/** "2568-09-26" → "26 กันยายน 2568" */
function thaiDate(be: string): string {
  const [year = "", month = "", day = ""] = be.split("-");
  return `${Number.parseInt(day, 10)} ${THAI_MONTHS[Number.parseInt(month, 10) - 1] ?? ""} ${year}`;
}

const text = (value: string, bold = false): XlsxCell => ({ kind: "text", value, bold });
const head = (value: string): XlsxCell => ({ kind: "text", value, bold: true, align: "center" });
const money = (satang: bigint, bold = false): XlsxCell => ({ kind: "number", value: signedDecimal(satang, 100n, 2), format: "money", bold });

function signedDecimal(value: bigint, scale: bigint, places: number): string {
  const sign = value < 0n ? "-" : "";
  const magnitude = value < 0n ? -value : value;
  return `${sign}${magnitude / scale}.${(magnitude % scale).toString().padStart(places, "0")}`;
}

/** ส่วนต่างพร้อมเครื่องหมาย ใช้เครื่องหมายลบจริง (U+2212) แบบที่พิมพ์บนเอกสาร */
function signedBaht(satang: bigint): string {
  if (satang < 0n) return `−${formatBaht(-satang)}`;
  return formatBaht(satang);
}

export function buildReductionSheet(result: ReductionResult, project: ExportProject, source: typeof w651Source): XlsxSheet {
  const southern = result.southernBorder;
  const width = southern ? 10 : 9;
  const pad = (cells: XlsxCell[]): XlsxCell[] => [...cells, ...Array<XlsxCell>(Math.max(0, width - cells.length)).fill(null)];
  /** ป้ายอยู่คอลัมน์รายการ ค่าอยู่คอลัมน์ค่างานต้นทุน */
  const labelled = (label: string, value: XlsxCell): XlsxCell[] => pad([null, text(label), null, null, value]);

  const rows: XlsxCell[][] = [];
  rows.push(pad([null, text("การปรับลดราคาในแบบแสดงรายการ ปริมาณงาน และราคา", true)]));
  rows.push(labelled("โครงการ", project.name ? text(project.name) : null));
  rows.push(labelled("หน่วยงานเจ้าของโครงการ", project.agency ? text(project.agency) : null));
  rows.push(labelled("ชื่อผู้รับจ้าง", project.contractor ? text(project.contractor) : null));
  rows.push(labelled("วงเงินงบประมาณ (บาท)", project.budgetSatang === null ? null : money(project.budgetSatang)));
  rows.push(pad([]));

  const { rate } = result;
  rows.push(labelled(southern ? "ราคากลาง (บวกเพิ่มร้อยละ 5)" : "ราคากลาง", money(result.centralTotalSatang)));
  rows.push(labelled("หัก ค่าใช้จ่ายพิเศษตามข้อกำหนด", money(result.specialTotalSatang)));
  rows.push(labelled("(1) ราคากลางหักค่าใช้จ่ายพิเศษ", money(rate.netCentralSatang)));
  rows.push(labelled("ราคาที่เสนอ", money(result.bidSatang)));
  rows.push(labelled("(2) ราคาที่เสนอหักค่าใช้จ่ายพิเศษ", money(rate.netBidSatang)));
  rows.push(labelled("(3) ผลต่าง (1) − (2)", money(rate.differenceSatang)));
  rows.push(labelled("ผลต่าง (3) เทียบกับ (1) คิดเป็นร้อยละ", text(formatPercentBp(rate.percentBp))));
  rows.push(labelled("ตัวคูณ", text(formatMultiplierBp(rate.multiplierBp))));
  rows.push(pad([]));

  rows.push([
    head("ลำดับที่"),
    head("รายการ"),
    head("หน่วย"),
    head("จำนวน"),
    head("ค่างานต้นทุน"),
    head("Factor F / Vat"),
    head("ราคากลาง"),
    ...(southern ? [head("ราคากลางบวกเพิ่มร้อยละ 5")] : []),
    head("ราคาที่ปรับลด"),
    head("ราคาต่อหน่วย")
  ]);

  let receiverLabel = "";
  for (const line of result.lines) {
    if (line.kind === "item") {
      const isReceiver = line.id === result.receiverRowId;
      if (isReceiver) receiverLabel = [line.no, line.title].filter(Boolean).join(" ");
      rows.push([
        line.no ? text(line.no) : null,
        text(isReceiver ? `${line.title} (*)` : line.title),
        line.unit ? text(line.unit) : null,
        { kind: "number", value: signedDecimal(line.quantityMilli, QUANTITY_SCALE, 3), format: "quantity" },
        line.costSatang === null ? null : money(line.costSatang),
        line.factorTenThousandths === null
          ? null
          : { kind: "number", value: signedDecimal(line.factorTenThousandths, FACTOR_SCALE, 4), format: "factor" },
        money(line.baseCentralSatang),
        ...(southern ? [money(line.centralSatang)] : []),
        money(line.reducedSatang),
        money(line.unitPriceSatang)
      ]);
      continue;
    }
    if (line.kind === "subtotal") {
      rows.push([
        null,
        text(`รวม${line.title}`, true),
        null,
        null,
        null,
        null,
        money(line.baseCentralSatang, true),
        ...(southern ? [money(line.centralSatang, true)] : []),
        money(line.reducedSatang, true),
        null
      ]);
      continue;
    }
    rows.push(pad([line.no ? text(line.no, line.kind !== "heading") : null, text(line.title, line.kind !== "heading")]));
  }

  rows.push([
    null,
    text("วงเงินรวม", true),
    null,
    null,
    null,
    null,
    money(result.baseCentralTotalSatang, true),
    ...(southern ? [money(result.centralTotalSatang, true)] : []),
    money(result.reducedTotalSatang, true),
    null
  ]);
  rows.push(pad([]));
  rows.push(pad([null, text(`หมายเหตุ (*) ${w651Quotes.difference_note}`)]));
  rows.push(pad([null, text(`ส่วนต่าง ${signedBaht(result.deltaSatang)} บาท ปรับที่รายการ ${receiverLabel}`)]));
  rows.push(pad([null, text(`ที่มา: หนังสือ ${source.documentNumber} ลงวันที่ ${thaiDate(source.documentDateBE)} ${source.url}`)]));
  rows.push(pad([null, text(DISCLAIMER)]));

  return {
    name: SHEET_NAME,
    columnWidths: [9, 52, 9, 11, 16, 10, 16, ...(southern ? [16] : []), 16, 14],
    rows
  };
}

