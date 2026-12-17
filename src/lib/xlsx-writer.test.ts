import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildXlsx, type XlsxSheet } from "./xlsx-writer";

type Entry = { name: string; crc: number; size: number; data: Uint8Array };

/** อ่าน ZIP จาก central directory ตามมาตรฐาน — ไม่พึ่งโค้ดของตัวเขียน */
function readZip(bytes: Uint8Array): Entry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const endAt = bytes.length - 22;
  expect(view.getUint32(endAt, true)).toBe(0x06054b50);
  const count = view.getUint16(endAt + 10, true);
  let at = view.getUint32(endAt + 16, true);
  const decoder = new TextDecoder();
  const entries: Entry[] = [];
  for (let i = 0; i < count; i += 1) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    expect(view.getUint16(at + 10, true)).toBe(0);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const localAt = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    expect(view.getUint32(localAt, true)).toBe(0x04034b50);
    const localName = view.getUint16(localAt + 26, true);
    const localExtra = view.getUint16(localAt + 28, true);
    const dataAt = localAt + 30 + localName + localExtra;
    entries.push({ name, crc, size, data: bytes.subarray(dataAt, dataAt + size) });
    at += 46 + nameLength + extra + comment;
  }
  return entries;
}

const sheet: XlsxSheet = {
  name: "ปรับลดราคา ว 651",
  columnWidths: [8, 40, 16],
  rows: [
    [{ kind: "text", value: "ลำดับที่", bold: true, align: "center" }, { kind: "text", value: "รายการ <&>\" เสาเหล็กกล่อง", bold: true }, null],
    [null, { kind: "text", value: "ตัด\u0001อักขระ\u0008ควบคุม" }, { kind: "number", value: "6194991.36", format: "money" }],
    [{ kind: "text", value: "=SUM(A1:A2)" }, { kind: "number", value: "1.2592", format: "factor" }, { kind: "number", value: "-2161.44", format: "money", bold: true }]
  ]
};

const sheetXml = (bytes: Uint8Array) => {
  const entry = readZip(bytes).find((one) => one.name === "xl/worksheets/sheet1.xml");
  if (!entry) throw new Error("ไม่มีแผ่นงาน");
  return new TextDecoder().decode(entry.data);
};

describe("buildXlsx", () => {
  it("ZIP มีหกไฟล์ชื่อถูก และ CRC ตรงกับ zlib ทุกไฟล์", () => {
    const entries = readZip(buildXlsx(sheet));
    expect(entries.map((entry) => entry.name)).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/worksheets/sheet1.xml"
    ]);
    for (const entry of entries) {
      expect(entry.data.length, entry.name).toBe(entry.size);
      expect(entry.crc, entry.name).toBe(crc32(entry.data));
    }
  });

  it("สร้างสองครั้งได้ไบต์เดียวกันทุกไบต์", () => {
    expect(Buffer.from(buildXlsx(sheet)).equals(Buffer.from(buildXlsx(sheet)))).toBe(true);
  });

  it("escape ข้อความ ตัดอักขระควบคุม เก็บภาษาไทยครบ และข้อความไม่กลายเป็นสูตร", () => {
    const xml = sheetXml(buildXlsx(sheet));
    expect(xml).toContain("รายการ &lt;&amp;&gt;&quot; เสาเหล็กกล่อง");
    expect(xml).toContain("ตัดอักขระควบคุม");
    expect(xml).not.toContain("\u0001");
    expect(xml).toContain('<c r="A3" s="1" t="inlineStr"><is><t xml:space="preserve">=SUM(A1:A2)</t></is></c>');
    expect(xml).not.toContain("<f>");
    expect(xml).toContain('<c r="C2" s="9"><v>6194991.36</v></c>');
    expect(xml).toContain('<c r="B3" s="11"><v>1.2592</v></c>');
    expect(xml).toContain('<c r="C3" s="10"><v>-2161.44</v></c>');
    expect(xml).toContain('<col min="2" max="2" width="40" customWidth="1"/>');
    const workbook = new TextDecoder().decode(readZip(buildXlsx(sheet)).find((one) => one.name === "xl/workbook.xml")?.data);
    expect(workbook).toContain('name="ปรับลดราคา ว 651"');
  });

  it("ค่าตัวเลขที่ไม่ใช่สตริงทศนิยม และชื่อแผ่นงานที่ Excel ไม่รับ โยน Error", () => {
    for (const value of ["1,000.00", "1e5", "", "NaN", "12."]) {
      expect(() => buildXlsx({ name: "a", columnWidths: [], rows: [[{ kind: "number", value, format: "money" }]] }), value).toThrow();
    }
    expect(() => buildXlsx({ name: "a/b", columnWidths: [], rows: [] })).toThrow();
    expect(() => buildXlsx({ name: "x".repeat(32), columnWidths: [], rows: [] })).toThrow();
  });
});
