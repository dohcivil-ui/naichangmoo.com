/**
 * ตัวเขียนไฟล์ .xlsx ขั้นต่ำ — แผ่นงานเดียว ค่าเป็นตัวเลขจริง ไม่มีสูตร
 *
 * เขียนเองแทนการเพิ่ม dependency เพราะไลบรารี Excel บน npm ที่มีอยู่ ตัวหนึ่งค้างรุ่นที่มีช่องโหว่
 * อีกตัวลากของพ่วงจำนวนมาก และ `pnpm audit` ต้องสะอาด ส่วน CSV ไม่มีความกว้างคอลัมน์และตัวหนา
 *
 * ไฟล์ .xlsx คือ ZIP ของ XML หกไฟล์ (Office Open XML) ที่นี่เก็บแบบไม่บีบอัด (method 0)
 * CRC-32 เขียนเอง และวันที่ในหัว ZIP เป็นค่าคงที่ ผลลัพธ์จึงเหมือนเดิมทุกไบต์เมื่อข้อมูลเดิม
 *
 * ไม่ import อะไรนอกภาษา จึงรันในเบราว์เซอร์ได้
 *
 * ข้อความเป็น inline string (`t="inlineStr"`) จึงไม่มีตาราง sharedStrings และไม่มีทางถูกตีความเป็นสูตร
 * ค่าตัวเลขรับเป็นสตริงทศนิยมเท่านั้น เพื่อไม่ให้เงินผ่าน `number` ทศนิยมลอยตัวระหว่างทาง
 */

export type XlsxCell =
  | null
  | { kind: "text"; value: string; bold?: boolean; align?: "left" | "center" | "right" }
  | { kind: "number"; value: string; format: "money" | "factor" | "quantity"; bold?: boolean };

export type XlsxSheet = { name: string; columnWidths: readonly number[]; rows: readonly (readonly XlsxCell[])[] };

const DECIMAL = /^-?\d+(\.\d+)?$/;

// ---------------------------------------------------------------------------
// XML
// ---------------------------------------------------------------------------

/** ตัดอักขระที่ XML 1.0 ไม่รับ (อักขระควบคุม และ surrogate ที่ไม่มีคู่) แล้ว escape */
function xmlText(value: string): string {
  let clean = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    const allowed =
      code === 0x9 || code === 0xa || code === 0xd ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd) ||
      (code >= 0x10000 && code <= 0x10ffff);
    if (allowed) clean += char;
  }
  return clean.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";

const ALIGNS = [undefined, "left", "center", "right"] as const;
const FORMATS = ["money", "factor", "quantity"] as const;
const NUM_FMT_ID: Record<(typeof FORMATS)[number], number> = { money: 164, factor: 165, quantity: 166 };

/**
 * ตารางสไตล์ตายตัว: 0 = ค่าตั้งต้น · 1–8 = ข้อความ (ตัวหนา × การจัดแนว) · 9–14 = ตัวเลข (รูปแบบ × ตัวหนา)
 */
function textStyle(bold: boolean, align: "left" | "center" | "right" | undefined): number {
  return 1 + (bold ? 4 : 0) + ALIGNS.indexOf(align);
}

function numberStyle(format: (typeof FORMATS)[number], bold: boolean): number {
  return 9 + FORMATS.indexOf(format) * 2 + (bold ? 1 : 0);
}

function stylesXml(): string {
  const xfs: string[] = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  for (const bold of [false, true]) {
    for (const align of ALIGNS) {
      const font = bold ? ' fontId="1" applyFont="1"' : ' fontId="0"';
      xfs.push(
        align
          ? `<xf numFmtId="0"${font} fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="${align}" vertical="top" wrapText="1"/></xf>`
          : `<xf numFmtId="0"${font} fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>`
      );
    }
  }
  for (const format of FORMATS) {
    for (const bold of [false, true]) {
      const font = bold ? ' fontId="1" applyFont="1"' : ' fontId="0"';
      xfs.push(`<xf numFmtId="${NUM_FMT_ID[format]}"${font} fillId="0" borderId="0" xfId="0" applyNumberFormat="1"><alignment vertical="top"/></xf>`);
    }
  }
  return (
    XML_HEAD +
    `<styleSheet xmlns="${MAIN_NS}">` +
    '<numFmts count="3">' +
    '<numFmt numFmtId="164" formatCode="#,##0.00"/>' +
    '<numFmt numFmtId="165" formatCode="0.0000"/>' +
    '<numFmt numFmtId="166" formatCode="#,##0.00#"/>' +
    "</numFmts>" +
    '<fonts count="2"><font><sz val="11"/><name val="Tahoma"/></font><font><b/><sz val="11"/><name val="Tahoma"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>` +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    "</styleSheet>"
  );
}

function columnName(index: number): string {
  let name = "";
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function cellXml(cell: XlsxCell, ref: string): string {
  if (cell === null) return "";
  if (cell.kind === "text") {
    const style = textStyle(cell.bold === true, cell.align);
    return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlText(cell.value)}</t></is></c>`;
  }
  if (!DECIMAL.test(cell.value)) {
    throw new Error(`ค่าตัวเลข "${cell.value}" ในช่อง ${ref} ไม่ใช่สตริงทศนิยม`);
  }
  return `<c r="${ref}" s="${numberStyle(cell.format, cell.bold === true)}"><v>${cell.value}</v></c>`;
}

function sheetXml(sheet: XlsxSheet): string {
  const cols = sheet.columnWidths
    .map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`)
    .join("");
  const rows = sheet.rows
    .map((row, rowIndex) => {
      const cells = row.map((cell, colIndex) => cellXml(cell, `${columnName(colIndex)}${rowIndex + 1}`)).join("");
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    })
    .join("");
  return (
    XML_HEAD +
    `<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">` +
    (cols ? `<cols>${cols}</cols>` : "") +
    `<sheetData>${rows}</sheetData>` +
    "</worksheet>"
  );
}

const INVALID_SHEET_NAME = /[[\]:*?/\\]/;

function packageFiles(sheet: XlsxSheet): [string, string][] {
  if (sheet.name.length === 0 || sheet.name.length > 31 || INVALID_SHEET_NAME.test(sheet.name)) {
    throw new Error(`ชื่อแผ่นงาน "${sheet.name}" ใช้ใน Excel ไม่ได้`);
  }
  return [
    [
      "[Content_Types].xml",
      XML_HEAD +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        "</Types>"
    ],
    [
      "_rels/.rels",
      XML_HEAD +
        `<Relationships xmlns="${PKG_REL_NS}">` +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        "</Relationships>"
    ],
    [
      "xl/workbook.xml",
      XML_HEAD +
        `<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">` +
        `<sheets><sheet name="${xmlText(sheet.name)}" sheetId="1" r:id="rId1"/></sheets>` +
        "</workbook>"
    ],
    [
      "xl/_rels/workbook.xml.rels",
      XML_HEAD +
        `<Relationships xmlns="${PKG_REL_NS}">` +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        "</Relationships>"
    ],
    ["xl/styles.xml", stylesXml()],
    ["xl/worksheets/sheet1.xml", sheetXml(sheet)]
  ];
}

// ---------------------------------------------------------------------------
// ZIP (stored)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** 1 มกราคม 1980 00:00 — วันแรกที่รูปแบบเวลาของ ZIP แทนได้ ใช้คงที่ให้ผลซ้ำได้ทุกครั้ง */
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
/** บิต 11: ชื่อไฟล์เป็น UTF-8 */
const UTF8_FLAG = 0x0800;

function zipStored(files: readonly [string, Uint8Array][]): Uint8Array {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const [name, data] of files) {
    const nameBytes = encoder.encode(name);
    const crc = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, UTF8_FLAG, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, DOS_TIME, true);
    lv.setUint16(12, DOS_DATE, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, UTF8_FLAG, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, DOS_TIME, true);
    cv.setUint16(14, DOS_DATE, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    locals.push(local, data);
    centrals.push(central);
    offset += local.length + data.length;
  }

  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const parts = [...locals, ...centrals, end];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** สร้างไฟล์ .xlsx หนึ่งแผ่นงาน · ค่าตัวเลขที่ไม่ใช่สตริงทศนิยมเป็นบั๊กของผู้เรียก จึงโยน Error */
export function buildXlsx(sheet: XlsxSheet): Uint8Array {
  const encoder = new TextEncoder();
  return zipStored(packageFiles(sheet).map(([name, xml]) => [name, encoder.encode(xml)]));
}
