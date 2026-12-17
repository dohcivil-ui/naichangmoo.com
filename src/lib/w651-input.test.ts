import { describe, expect, it } from "vitest";
import dataset from "@/data/cgd/cgd-w651-be2568.json";
import { formatBaht, parseBaht } from "./thai-baht";
import { MAX_ROWS, parseBoqPaste, parseFactor, parseQuantity, toW651Rows, type DraftRow } from "./w651-input";
import { centralFromCost, reduceBoq } from "./w651-reduction";

type DataRow =
  | { kind: "group" | "subgroup" | "heading"; id: string; no: string; title: string }
  | { kind: "item"; id: string; no: string; title: string; unit: string; quantity: string; cost: string; factor: string; special: boolean };

const exampleRows = (dataset.examples[0] as { rows: DataRow[] }).rows;
const money = (raw: string) => {
  const parsed = parseBaht(raw);
  if (!parsed.ok) throw new Error(raw);
  return formatBaht(parsed.satang);
};

function counter() {
  let n = 0;
  return () => `r${(n += 1)}`;
}

/** ตัวอย่างที่ 1 ในรูปที่ผู้ใช้คัดลอกจากตารางสิ่งที่ส่งมาด้วย 1: 7 คอลัมน์ มีหัวตาราง แถวรวม และลูกน้ำ */
function exampleTsv(): string {
  const lines = ["ลำดับที่\tรายการ\tหน่วย\tจำนวน\tค่างานต้นทุน\tFactor F / Vat\tราคากลาง"];
  let openTitle: string | null = null;
  for (const row of exampleRows) {
    if (row.kind === "group" && openTitle) lines.push(`\tรวม ${openTitle}\t\t\t\t\t`);
    if (row.kind === "group") openTitle = row.title;
    if (row.kind !== "item") {
      lines.push(`${row.no}\t${row.title}\t\t\t\t\t`);
      continue;
    }
    const cost = parseBaht(row.cost);
    if (!cost.ok) throw new Error(row.cost);
    const central = centralFromCost(cost.satang, BigInt(row.factor.replace(".", "")));
    lines.push(`${row.no}\t- ${row.title}\t${row.unit}\t${row.quantity}.00\t${money(row.cost)}\t${row.factor}\t${formatBaht(central)}`);
  }
  lines.push(`\tรวม ${openTitle}\t\t\t1,000,000.00\t\t1,000,000.00`);
  lines.push("\t\t\t\tวงเงินรวม\t\t25,181,816.00");
  return `${lines.join("\r\n")}\r\n`;
}

describe("parseQuantity และ parseFactor", () => {
  it("รับทศนิยมตามสเกลและปฏิเสธพร้อมเหตุผล", () => {
    expect(parseQuantity("100")).toEqual({ ok: true, milli: 100000n });
    expect(parseQuantity("5,014.60")).toEqual({ ok: true, milli: 5014600n });
    expect(parseQuantity("1.234")).toEqual({ ok: true, milli: 1234n });
    expect(parseQuantity("")).toEqual({ ok: false, code: "required" });
    expect(parseQuantity("abc")).toEqual({ ok: false, code: "not_a_number" });
    expect(parseQuantity("0")).toEqual({ ok: false, code: "not_positive" });
    expect(parseQuantity("-3")).toEqual({ ok: false, code: "not_positive" });
    expect(parseQuantity("1.2345")).toEqual({ ok: false, code: "too_many_decimals" });
    expect(parseQuantity("1234567890123")).toEqual({ ok: false, code: "too_large" });
    expect(parseFactor("1.2592")).toEqual({ ok: true, tenThousandths: 12592n });
    expect(parseFactor("1.07")).toEqual({ ok: true, tenThousandths: 10700n });
    expect(parseFactor("1.25921")).toEqual({ ok: false, code: "too_many_decimals" });
    expect(parseFactor("0")).toEqual({ ok: false, code: "not_positive" });
  });
});

const draft = (overrides: Partial<DraftRow>): DraftRow => ({
  id: "a",
  kind: "item",
  no: "",
  title: "รายการ",
  unit: "ม.",
  quantity: "10",
  cost: "",
  factor: "",
  central: "",
  special: false,
  ...overrides
});

describe("toW651Rows", () => {
  it("ราคากลางที่กรอกชนะ และว่างแล้วคิดจากค่างานต้นทุน × Factor ปัดปกติ", () => {
    const { rows, issues } = toW651Rows([
      draft({ id: "given", central: "1,000.00" }),
      draft({ id: "computed", cost: "53,868.00", factor: "1.3607" })
    ]);
    expect(issues).toEqual([]);
    expect(rows.map((row) => (row.kind === "item" ? row.centralSatang : null))).toEqual([100000n, 7329819n]);
  });

  it("มีครบสามช่องแต่ไม่เท่า: ใช้ค่าที่กรอกแล้วเตือน ไม่บล็อก", () => {
    const { rows, issues } = toW651Rows([draft({ cost: "1,000.00", factor: "1.2592", central: "1,300.00" })]);
    expect(issues).toEqual([
      { rowId: "a", field: "central", severity: "warning", code: "central_differs_from_cost_times_factor", computedSatang: 125920n }
    ]);
    expect(rows).toHaveLength(1);
  });

  it("ทุก code ของข้อผิดพลาด และแถวที่ผิดไม่ถูกส่งต่อ", () => {
    const { rows, issues } = toW651Rows([
      { id: "g", kind: "group", no: "1", title: "กลุ่ม", unit: "", quantity: "", cost: "", factor: "", central: "", special: false },
      draft({ id: "q-required", quantity: "", central: "1.00" }),
      draft({ id: "q-nan", quantity: "สิบ", central: "1.00" }),
      draft({ id: "c-zero", central: "0" }),
      draft({ id: "c-decimals", central: "1.001" }),
      draft({ id: "c-large", central: "9999999999999999" }),
      draft({ id: "no-factor", cost: "100.00" }),
      draft({ id: "no-central", factor: "1.2592" }),
      draft({ id: "bad-cost", cost: "-5", factor: "1.2592" })
    ]);
    expect(rows.map((row) => row.id)).toEqual(["g"]);
    expect(issues.map((issue) => [issue.rowId, issue.field, issue.code])).toEqual([
      ["q-required", "quantity", "required"],
      ["q-nan", "quantity", "not_a_number"],
      ["c-zero", "central", "not_positive"],
      ["c-decimals", "central", "too_many_decimals"],
      ["c-large", "central", "too_large"],
      ["no-factor", "factor", "factor_required_with_cost"],
      ["no-central", "central", "required"],
      ["bad-cost", "cost", "not_positive"]
    ]);
    expect(issues.every((issue) => issue.severity === "error")).toBe(true);
  });
});

describe("parseBoqPaste", () => {
  it("วางตัวอย่างที่ 1 แบบ 7 คอลัมน์ แล้วคำนวณได้ยอดเท่าราคาเสนอ", () => {
    const outcome = parseBoqPaste(exampleTsv(), counter());
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.counts).toEqual({ items: 24, headings: 9, skipped: 5 });
    expect(outcome.skipped.map((skip) => [skip.line, skip.reason])).toEqual([
      [1, "blank"],
      [29, "subtotal"],
      [33, "subtotal"],
      [37, "subtotal"],
      [38, "unreadable"]
    ]);

    const special = outcome.rows.filter((row) => row.kind === "item" && row.special).map((row) => row.no);
    expect(special).toEqual(["3.1", "3.2"]);
    expect(outcome.rows.filter((row) => row.kind === "group").map((row) => row.no)).toEqual(["1", "2", "3"]);
    expect(outcome.rows.filter((row) => row.kind === "subgroup").map((row) => row.no)).toEqual(["1.1", "1.2", "1.3"]);

    const { rows, issues } = toW651Rows(outcome.rows);
    expect(issues).toEqual([]);
    const reduced = reduceBoq({ rows, bidSatang: 2480000000n, southernBorder: false, receiverRowId: null });
    if (!reduced.ok) throw new Error(JSON.stringify(reduced.rejections.map((one) => one.reason)));
    expect(formatBaht(reduced.result.reducedTotalSatang)).toBe("24,800,000.00");
    expect(reduced.result.rate.percentBp).toBe(157n);
  });

  it("6 คอลัมน์ไม่มีราคากลาง และ 5 คอลัมน์ถือว่าคอลัมน์สุดท้ายคือราคากลาง", () => {
    const six = parseBoqPaste("1\tงาน\t\t\t\t\n\tก\tม.\t80\t800,000.00\t1.2592", counter());
    if (!six.ok) throw new Error(six.reason);
    expect(six.rows[1]).toMatchObject({ kind: "item", quantity: "80", cost: "800000.00", factor: "1.2592", central: "" });

    const five = parseBoqPaste("\tก\tม.\t80\t1,007,360.00", counter());
    if (!five.ok) throw new Error(five.reason);
    expect(five.rows[0]).toMatchObject({ kind: "item", cost: "", factor: "", central: "1007360.00" });
  });

  it("แยกบรรทัดได้ทั้ง \\r\\n \\n \\r ตัด NBSP และขีดเดียวคือว่าง", () => {
    const outcome = parseBoqPaste(" \tก \tม.\t1\t-\t-\t10.00\r\tข\tม.\t2\t-\t-\t20.00\n\tค\tม.\t3\t\t\t30.00", counter());
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.rows.map((row) => [row.title, row.quantity, row.cost, row.central])).toEqual([
      ["ก", "1", "", "10.00"],
      ["ข", "2", "", "20.00"],
      ["ค", "3", "", "30.00"]
    ]);
  });

  it("ว่าง น้อยกว่า 5 คอลัมน์ และเกินเพดาน", () => {
    expect(parseBoqPaste(" \r\n ", counter())).toEqual({ ok: false, reason: "empty" });
    expect(parseBoqPaste("1\tก\tม.\t2", counter())).toEqual({ ok: false, reason: "too_few_columns" });
    const many = Array.from({ length: MAX_ROWS + 1 }, (_, i) => `\tแถว ${i}\tม.\t1\t1.00`).join("\n");
    expect(parseBoqPaste(many, counter())).toEqual({ ok: false, reason: "too_many_rows" });
  });

  it("จำนวนอ่านไม่ออก และแถวที่จัดชนิดไม่ได้ ถูกข้ามพร้อมเลขบรรทัด", () => {
    const outcome = parseBoqPaste("\tก\tม.\tสิบ\t10.00\n\tข\tม.\t1\t10.00\nก\tหัวข้อแปลก\t\t\t", counter());
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.skipped).toEqual([
      { line: 1, reason: "unreadable", text: "\tก\tม.\tสิบ\t10.00" },
      { line: 3, reason: "unreadable", text: "ก\tหัวข้อแปลก\t\t\t" }
    ]);
    expect(outcome.counts).toEqual({ items: 1, headings: 0, skipped: 2 });
  });
});
