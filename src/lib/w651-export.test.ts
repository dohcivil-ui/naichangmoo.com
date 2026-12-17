import { describe, expect, it } from "vitest";
import dataset from "@/data/cgd/cgd-w651-be2568.json";
import { toW651Rows, type DraftRow } from "./w651-input";
import { buildReductionSheet } from "./w651-export";
import { reduceBoq, w651Source, type ReductionResult } from "./w651-reduction";
import type { XlsxCell } from "./xlsx-writer";

type DataRow = Omit<DraftRow, "central" | "unit" | "quantity" | "cost" | "factor" | "special"> &
  Partial<Pick<DraftRow, "unit" | "quantity" | "cost" | "factor" | "special">>;

const drafts: DraftRow[] = (dataset.examples[0] as { rows: DataRow[] }).rows.map((row) => ({
  unit: "",
  quantity: "",
  cost: "",
  factor: "",
  special: false,
  ...row,
  central: ""
}));

function example(southernBorder: boolean): ReductionResult {
  const { rows, issues } = toW651Rows(drafts);
  expect(issues).toEqual([]);
  const outcome = reduceBoq({ rows, bidSatang: 2480000000n, southernBorder, receiverRowId: null });
  if (!outcome.ok) throw new Error("ตัวอย่างต้องคำนวณผ่าน");
  return outcome.result;
}

const project = { name: "อาคารสำนักงาน", agency: "", contractor: "", budgetSatang: 2700000000n };

const textOf = (cell: XlsxCell | undefined) => (cell && cell.kind === "text" ? cell.value : null);
const findRow = (rows: readonly (readonly XlsxCell[])[], title: string) => {
  const row = rows.find((cells) => textOf(cells[1]) === title);
  if (!row) throw new Error(`ไม่พบแถว ${title}`);
  return row;
};
const numberOf = (cell: XlsxCell | undefined) => (cell && cell.kind === "number" ? cell.value : null);

describe("buildReductionSheet", () => {
  it("ตัวอย่างที่ 1: แถวรับส่วนต่างมี (*) ค่าตรงหนังสือ และวงเงินรวมเท่าราคาเสนอ", () => {
    const sheet = buildReductionSheet(example(false), project, w651Source);
    expect(sheet.name).toBe("ปรับลดราคา ว 651");
    const header = sheet.rows.find((cells) => textOf(cells[0]) === "ลำดับที่");
    expect(header?.map(textOf)).toEqual(["ลำดับที่", "รายการ", "หน่วย", "จำนวน", "ค่างานต้นทุน", "Factor F / Vat", "ราคากลาง", "ราคาที่ปรับลด", "ราคาต่อหน่วย"]);

    const post = findRow(sheet.rows, "เสาเหล็กกล่อง (*)");
    expect(post.map(numberOf)).toEqual([null, null, null, "100.000", "5000000.00", "1.2592", "6296000.00", "6194991.36", "61949.91"]);

    const total = findRow(sheet.rows, "วงเงินรวม");
    expect(numberOf(total[6])).toBe("25181816.00");
    expect(numberOf(total[7])).toBe("24800000.00");

    expect(numberOf(findRow(sheet.rows, "รวมงานโครงสร้างวิศวกรรม")[7])).toBe("8958921.48");
    expect(textOf(sheet.rows.find((cells) => textOf(cells[1])?.endsWith("คิดเป็นร้อยละ"))?.[4])).toBe("1.57");
    expect(textOf(findRow(sheet.rows, "ตัวคูณ")[4])).toBe("0.9843");
    expect(numberOf(findRow(sheet.rows, "วงเงินงบประมาณ (บาท)")[4])).toBe("27000000.00");
    expect(findRow(sheet.rows, "หน่วยงานเจ้าของโครงการ")[4]).toBeNull();

    const notes = sheet.rows.map((cells) => textOf(cells[1]) ?? "");
    expect(notes).toContain("ส่วนต่าง −2,161.44 บาท ปรับที่รายการ เสาเหล็กกล่อง");
    expect(notes.some((one) => one.startsWith("หมายเหตุ (*) ส่วนต่างนี้ให้ปรับเพิ่ม/ลด"))).toBe(true);
    expect(notes).toContain(`ที่มา: หนังสือ กค (กวจ) 0405.3/ว 651 ลงวันที่ 26 กันยายน 2568 ${w651Source.url}`);
    expect(notes).toContain("คำนวณตามหนังสือ ว 651 โปรดตรวจสอบกับเจ้าหน้าที่พัสดุ");
  });

  it("ชายแดนใต้มีคอลัมน์ราคากลางบวกเพิ่มร้อยละ 5", () => {
    const sheet = buildReductionSheet(example(true), project, w651Source);
    const header = sheet.rows.find((cells) => textOf(cells[0]) === "ลำดับที่");
    expect(header).toHaveLength(10);
    expect(textOf(header?.[7])).toBe("ราคากลางบวกเพิ่มร้อยละ 5");
    expect(sheet.columnWidths).toHaveLength(10);
    const post = findRow(sheet.rows, "เสาเหล็กกล่อง (*)");
    expect(post.slice(6).map(numberOf)).toEqual(["6296000.00", "6610800.00", "6183088.17", "61830.88"]);
    const total = findRow(sheet.rows, "วงเงินรวม");
    expect(total.slice(6, 9).map(numberOf)).toEqual(["25181816.00", "26440906.80", "24800000.00"]);
  });

  it("ทุกเซลล์ตัวเลขเป็นสตริงทศนิยมตามจำนวนตำแหน่งของรูปแบบ ไม่ได้มาจาก Number()", () => {
    for (const southern of [false, true]) {
      const sheet = buildReductionSheet(example(southern), project, w651Source);
      let seen = 0;
      for (const cells of sheet.rows) {
        for (const cell of cells) {
          if (!cell || cell.kind !== "number") continue;
          seen += 1;
          const places = { money: 2, factor: 4, quantity: 3 }[cell.format];
          expect(cell.value).toMatch(new RegExp(`^-?\\d+\\.\\d{${places}}$`));
        }
      }
      expect(seen).toBeGreaterThan(100);
    }
  });
});
