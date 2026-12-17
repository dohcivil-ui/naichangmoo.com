import { describe, expect, it } from "vitest";
import dataset from "@/data/cgd/cgd-w651-be2568.json";
import { formatSatang, parseBaht } from "./thai-baht";
import {
  centralFromCost,
  classifyRecalculatedCase,
  formatMultiplierBp,
  formatPercentBp,
  formatQuantityMilli,
  reduceBoq,
  reductionRate,
  w651Examples,
  w651Source,
  withSouthernUplift,
  type ReductionResult,
  type ResultLine,
  type W651Row
} from "./w651-reduction";

/** ตัวเลขทศนิยมในไฟล์ข้อมูลเป็นสตริง แปลงเป็นจำนวนเต็มตามจำนวนตำแหน่งที่กำหนด */
function scaled(raw: string, places: number): bigint {
  const [whole = "0", fraction = ""] = raw.split(".");
  if (fraction.length > places) throw new Error(`${raw} มีทศนิยมเกิน ${places} ตำแหน่ง`);
  return BigInt(whole) * 10n ** BigInt(places) + BigInt(fraction.padEnd(places, "0") || "0");
}

function baht(raw: string): bigint {
  const parsed = parseBaht(raw);
  if (!parsed.ok) throw new Error(`อ่านเงิน ${raw} ไม่ได้`);
  return parsed.satang;
}

/** เงินในตัวอย่างพิมพ์ด้วยลูกน้ำ เทียบกับผลเป็นสตริงทศนิยมล้วน */
const money = (raw: string) => formatSatang(baht(raw));

type DataRow =
  | { kind: "group" | "subgroup" | "heading"; id: string; no: string; title: string }
  | { kind: "item"; id: string; no: string; title: string; unit: string; quantity: string; cost: string; factor: string; special: boolean };
type Expected = {
  percent: string;
  multiplier: string;
  items: Record<string, { central: string; reduced: string; unitPrice: string; baseCentral?: string }>;
  subtotals: Record<string, { central: string; reduced: string }>;
};
type FullExample = { id: string; title: string; bid: string; rows?: DataRow[]; expected: Expected };
type SummaryExample = {
  id: string;
  title: string;
  bid: string;
  summary: { centralTotal: string; specialTotal: string; netCentral: string; netBid: string; difference: string; percent: string; multiplier: string };
  lines: { cost: string; factor: string; quantity: string; central: string; reduced: string; unitPrice: string }[];
};

function toRow(row: DataRow): W651Row {
  if (row.kind !== "item") return { kind: row.kind, id: row.id, no: row.no, title: row.title };
  const item = row;
  const costSatang = baht(item.cost);
  const factorTenThousandths = scaled(item.factor, 4);
  return {
    kind: "item",
    id: item.id,
    no: item.no,
    title: item.title,
    unit: item.unit,
    quantityMilli: scaled(item.quantity, 3),
    costSatang,
    factorTenThousandths,
    centralSatang: centralFromCost(costSatang, factorTenThousandths),
    special: item.special
  };
}

const building = dataset.examples[0] as FullExample;
const southern = dataset.examples[1] as FullExample;
const exampleRows: W651Row[] = (building.rows ?? []).map(toRow);

function run(overrides: Partial<{ rows: W651Row[]; bidSatang: bigint; southernBorder: boolean; receiverRowId: string | null }> = {}) {
  return reduceBoq({
    rows: exampleRows,
    bidSatang: baht(building.bid),
    southernBorder: false,
    receiverRowId: null,
    ...overrides
  });
}

function ok(outcome: ReturnType<typeof reduceBoq>): ReductionResult {
  if (!outcome.ok) throw new Error(`คาดว่าคำนวณผ่าน แต่ถูกปฏิเสธ: ${JSON.stringify(outcome.rejections, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`);
  return outcome.result;
}

const itemLine = (result: ReductionResult, id: string) => {
  const line = result.lines.find((one): one is Extract<ResultLine, { kind: "item" }> => one.kind === "item" && one.id === id);
  if (!line) throw new Error(`ไม่พบรายการ ${id}`);
  return line;
};

const subtotalLine = (result: ReductionResult, ofId: string) => {
  const line = result.lines.find((one): one is Extract<ResultLine, { kind: "subtotal" }> => one.kind === "subtotal" && one.ofId === ofId);
  if (!line) throw new Error(`ไม่พบแถวรวมของ ${ofId}`);
  return line;
};

const fmt = (satang: bigint) => formatSatang(satang);

describe("ตัวอย่างที่ 1 งานก่อสร้างอาคาร (สิ่งที่ส่งมาด้วย 1 หน้า 5)", () => {
  const result = ok(run());

  it("ราคากลางรายแถวจากค่างานต้นทุน × Factor F ตรงหนังสือทุกแถว", () => {
    for (const [id, expected] of Object.entries(building.expected.items)) {
      expect(fmt(itemLine(result, id).centralSatang), id).toBe(expected.central);
    }
    expect(fmt(itemLine(result, "i01").centralSatang)).toBe(money("6,296,000.00"));
    expect(fmt(itemLine(result, "i21").centralSatang)).toBe(money("2,140,000.00"));
  });

  it("(1) (2) (3) ร้อยละ และตัวคูณ ตรงหนังสือ", () => {
    expect(fmt(result.centralTotalSatang)).toBe(money("25,181,816.00"));
    expect(fmt(result.specialTotalSatang)).toBe(money("1,000,000.00"));
    expect(fmt(result.rate.netCentralSatang)).toBe(money("24,181,816.00"));
    expect(fmt(result.rate.netBidSatang)).toBe(money("23,800,000.00"));
    expect(fmt(result.rate.differenceSatang)).toBe(money("381,816.00"));
    expect(result.rate.percentBp).toBe(157n);
    expect(result.rate.multiplierBp).toBe(9843n);
    expect(formatPercentBp(result.rate.percentBp)).toBe(building.expected.percent);
    expect(formatMultiplierBp(result.rate.multiplierBp)).toBe(building.expected.multiplier);
  });

  it("ส่วนต่างจากการตัดเศษลงแถวราคากลางสูงสุด (เสาเหล็กกล่อง)", () => {
    expect(fmt(result.sumBeforeDeltaSatang)).toBe(money("24,802,161.44"));
    expect(result.deltaSatang).toBe(-216144n);
    expect(result.receiverRowId).toBe("i01");
    expect(result.receiverIsDefault).toBe(true);
    expect(itemLine(result, "i01").receivedDeltaSatang).toBe(-216144n);
    expect(itemLine(result, "i02").receivedDeltaSatang).toBe(0n);
  });

  it("ราคาที่ปรับลดและราคาต่อหน่วยตรงหนังสือทุกแถว", () => {
    for (const [id, expected] of Object.entries(building.expected.items)) {
      const line = itemLine(result, id);
      expect(fmt(line.reducedSatang), `${id} ราคาที่ปรับลด`).toBe(expected.reduced);
      expect(fmt(line.unitPriceSatang), `${id} ราคาต่อหน่วย`).toBe(expected.unitPrice);
    }
    // ค่าที่พิมพ์ในสเปก คัดตรงจากภาพหน้า 5 เพื่อกันไฟล์ข้อมูลเพี้ยนเอง
    const printed: [string, string, string][] = [
      ["i01", "6,194,991.36", "61,949.91"],
      ["i02", "1,239,430.56", "24,788.61"],
      ["i03", "991,544.44", "12,394.30"],
      ["i04", "12,394.30", "154.92"],
      ["i05", "247,886.11", "3,098.57"],
      ["i06", "247,886.11", "6,197.15"],
      ["i07", "12,394.30", "123.94"],
      ["i08", "12,394.30", "123.94"],
      ["i09", "4,957,722.24", "49,577.22"],
      ["i10", "1,239,430.56", "24,788.61"],
      ["i11", "619,715.28", "3,098.57"],
      ["i12", "1,239,430.56", "24,788.61"],
      ["i13", "371,829.16", "1,859.14"],
      ["i14", "619,715.28", "12,394.30"],
      ["i15", "247,886.11", "3,098.57"],
      ["i16", "247,886.11", "4,131.43"],
      ["i17", "123,943.05", "1,549.28"],
      ["i18", "619,715.28", "6,197.15"],
      ["i19", "247,886.11", "3,098.57"],
      ["i20", "619,715.28", "3,098.57"],
      ["i21", "2,106,402.00", "42,128.04"],
      ["i22", "1,579,801.50", "31,596.03"],
      ["i23", "500,000.00", "500,000.00"],
      ["i24", "500,000.00", "500,000.00"]
    ];
    for (const [id, reduced, unit] of printed) {
      expect(fmt(itemLine(result, id).reducedSatang), id).toBe(money(reduced));
      expect(fmt(itemLine(result, id).unitPriceSatang), id).toBe(money(unit));
    }
  });

  it("แถวรวมกลุ่มย่อย กลุ่ม และวงเงินรวมตรงหนังสือ", () => {
    const printed: [string, string, string][] = [
      ["s11", "9,104,016.00", "8,958,921.48"],
      ["s12", "6,925,600.00", "6,816,868.08"],
      ["s13", "4,407,200.00", "4,338,006.94"],
      ["g1", "20,436,816.00", "20,113,796.50"],
      ["g2", "3,745,000.00", "3,686,203.50"],
      ["g3", "1,000,000.00", "1,000,000.00"]
    ];
    for (const [id, central, reduced] of printed) {
      expect(fmt(subtotalLine(result, id).centralSatang), id).toBe(money(central));
      expect(fmt(subtotalLine(result, id).reducedSatang), id).toBe(money(reduced));
      expect(fmt(subtotalLine(result, id).reducedSatang), id).toBe(building.expected.subtotals[id]?.reduced);
    }
    expect(fmt(result.reducedTotalSatang)).toBe(money("24,800,000.00"));
    expect(result.reducedTotalSatang).toBe(result.bidSatang);
  });

  it("แถวรวมของกลุ่มย่อยปิดก่อนแถวรวมของกลุ่ม และกลุ่มที่ไม่มีกลุ่มย่อยมีแถวรวมของกลุ่มอย่างเดียว", () => {
    const kinds = result.lines.map((line) => (line.kind === "subtotal" ? `รวม:${line.ofId}` : line.kind === "item" ? "item" : `${line.kind}:${line.id}`));
    const tail = kinds.filter((one) => one !== "item");
    expect(tail).toEqual([
      "group:g1", "subgroup:s11", "heading:h111", "heading:h112", "รวม:s11",
      "subgroup:s12", "รวม:s12",
      "subgroup:s13", "heading:h131", "รวม:s13", "รวม:g1",
      "group:g2", "รวม:g2",
      "group:g3", "รวม:g3"
    ]);
  });
});

describe("ตัวอย่างงานก่อสร้างใน 3 จังหวัดชายแดนภาคใต้ (สิ่งที่ส่งมาด้วย 1 หน้า 6)", () => {
  const result = ok(run({ southernBorder: true }));

  it("บวกร้อยละ 5 รายแถวรวมแถวค่าใช้จ่ายพิเศษ แล้วคิดเหมือนเดิม", () => {
    expect(fmt(result.baseCentralTotalSatang)).toBe(money("25,181,816.00"));
    expect(fmt(result.centralTotalSatang)).toBe(money("26,440,906.80"));
    expect(fmt(result.specialTotalSatang)).toBe(money("1,050,000.00"));
    expect(fmt(result.rate.netCentralSatang)).toBe(money("25,390,906.80"));
    expect(fmt(result.rate.netBidSatang)).toBe(money("23,750,000.00"));
    expect(fmt(result.rate.differenceSatang)).toBe(money("1,640,906.80"));
    expect(result.rate.percentBp).toBe(646n);
    expect(formatMultiplierBp(result.rate.multiplierBp)).toBe("0.9354");
    expect(fmt(result.sumBeforeDeltaSatang)).toBe(money("24,800,654.15"));
    expect(result.deltaSatang).toBe(-65415n);
    expect(result.receiverRowId).toBe("i01");
  });

  it("ทุกแถวตรงตัวเลขที่อ่านจากภาพหน้า 6", () => {
    const printed: [string, string, string, string][] = [
      ["i01", "6,610,800.00", "6,183,088.17", "61,830.88"],
      ["i02", "1,322,160.00", "1,236,748.46", "24,734.96"],
      ["i03", "1,057,728.00", "989,398.77", "12,367.48"],
      ["i04", "13,221.60", "12,367.48", "154.59"],
      ["i05", "264,432.00", "247,349.69", "3,091.87"],
      ["i06", "264,432.00", "247,349.69", "6,183.74"],
      ["i07", "13,221.60", "12,367.48", "123.67"],
      ["i08", "13,221.60", "12,367.48", "123.67"],
      ["i09", "5,288,640.00", "4,946,993.85", "49,469.93"],
      ["i10", "1,322,160.00", "1,236,748.46", "24,734.96"],
      ["i11", "661,080.00", "618,374.23", "3,091.87"],
      ["i12", "1,322,160.00", "1,236,748.46", "24,734.96"],
      ["i13", "396,648.00", "371,024.53", "1,855.12"],
      ["i14", "661,080.00", "618,374.23", "12,367.48"],
      ["i15", "264,432.00", "247,349.69", "3,091.87"],
      ["i16", "264,432.00", "247,349.69", "4,122.49"],
      ["i17", "132,216.00", "123,674.84", "1,545.93"],
      ["i18", "661,080.00", "618,374.23", "6,183.74"],
      ["i19", "264,432.00", "247,349.69", "3,091.87"],
      ["i20", "661,080.00", "618,374.23", "3,091.87"],
      ["i21", "2,247,000.00", "2,101,843.80", "42,036.87"],
      ["i22", "1,685,250.00", "1,576,382.85", "31,527.65"],
      ["i23", "525,000.00", "525,000.00", "525,000.00"],
      ["i24", "525,000.00", "525,000.00", "525,000.00"]
    ];
    for (const [id, central, reduced, unit] of printed) {
      const line = itemLine(result, id);
      expect(fmt(line.centralSatang), id).toBe(money(central));
      expect(fmt(line.reducedSatang), id).toBe(money(reduced));
      expect(fmt(line.unitPriceSatang), id).toBe(money(unit));
      const expected = southern.expected.items[id];
      expect(fmt(line.reducedSatang), id).toBe(expected?.reduced);
      expect(fmt(line.baseCentralSatang), id).toBe(expected?.baseCentral);
    }
  });

  it("แถวรวมและวงเงินรวม", () => {
    const printed: [string, string, string][] = [
      ["s11", "9,559,216.80", "8,941,037.22"],
      ["s12", "7,271,880.00", "6,802,116.54"],
      ["s13", "4,627,560.00", "4,328,619.59"],
      ["g1", "21,458,656.80", "20,071,773.35"],
      ["g2", "3,932,250.00", "3,678,226.65"],
      ["g3", "1,050,000.00", "1,050,000.00"]
    ];
    for (const [id, central, reduced] of printed) {
      expect(fmt(subtotalLine(result, id).centralSatang), id).toBe(money(central));
      expect(fmt(subtotalLine(result, id).reducedSatang), id).toBe(money(reduced));
    }
    expect(fmt(subtotalLine(result, "g1").baseCentralSatang)).toBe(money("20,436,816.00"));
    expect(fmt(result.reducedTotalSatang)).toBe(money("24,800,000.00"));
  });
});

describe("ตัวอย่างงานทาง สะพาน และท่อเหลี่ยม (หน้า 7) และงานชลประทาน (หน้า 8)", () => {
  for (const example of [dataset.examples[2], dataset.examples[3]] as SummaryExample[]) {
    const { summary, lines } = example;
    it(`${example.title}: ร้อยละ ราคากลางรายแถว และราคาที่ปรับลดรายแถว`, () => {
      const rated = reductionRate({
        centralTotalSatang: baht(summary.centralTotal),
        specialTotalSatang: baht(summary.specialTotal),
        bidSatang: baht(example.bid)
      });
      if (!rated.ok) throw new Error(rated.reason);
      expect(fmt(rated.rate.netCentralSatang)).toBe(summary.netCentral);
      expect(fmt(rated.rate.netBidSatang)).toBe(summary.netBid);
      expect(fmt(rated.rate.differenceSatang)).toBe(summary.difference);
      expect(formatPercentBp(rated.rate.percentBp)).toBe(summary.percent);
      expect(formatMultiplierBp(rated.rate.multiplierBp)).toBe(summary.multiplier);

      for (const line of lines) {
        const central = centralFromCost(baht(line.cost), scaled(line.factor, 4));
        expect(fmt(central)).toBe(line.central);
        const outcome = reduceBoq({
          rows: [
            { kind: "item", id: "x", no: "", title: "x", unit: "", quantityMilli: scaled(line.quantity, 3), costSatang: null, factorTenThousandths: null, centralSatang: central, special: false },
            { kind: "item", id: "big", no: "", title: "big", unit: "", quantityMilli: 1000n, costSatang: null, factorTenThousandths: null, centralSatang: central * 1000n, special: false }
          ],
          // เลือกราคาเสนอให้ได้ร้อยละเท่าตัวอย่าง แล้วให้แถวใหญ่รับส่วนต่าง แถวที่ตรวจจึงเป็นผลคูณล้วน
          bidSatang: (central * 1001n * rated.rate.multiplierBp) / 10000n,
          southernBorder: false,
          receiverRowId: "big"
        });
        const result = ok(outcome);
        expect(result.rate.multiplierBp).toBe(rated.rate.multiplierBp);
        expect(fmt(itemLine(result, "x").reducedSatang)).toBe(line.reduced);
        expect(fmt(itemLine(result, "x").unitPriceSatang)).toBe(line.unitPrice);
      }
    });
  }

  it("ค่าที่พิมพ์ในหนังสือ คัดตรงเพื่อกันไฟล์ข้อมูลเพี้ยนเอง", () => {
    expect(fmt(centralFromCost(baht("1,970.00"), 13607n))).toBe("2680.58");
    expect(fmt(centralFromCost(baht("34,320.00"), 13607n))).toBe("46699.22");
    expect(fmt(centralFromCost(baht("53,868.00"), 13607n))).toBe("73298.19");
    expect(fmt(centralFromCost(baht("1,958.40"), 13357n))).toBe("2615.83");
    // ปัดปกติ ไม่ใช่ตัดทิ้ง: 15,016.68 × 1.3357 = 20,057.7795 → 20,057.78
    expect(fmt(centralFromCost(baht("15,016.68"), 13357n))).toBe("20057.78");
    const road = reductionRate({ centralTotalSatang: baht("2,376,181.32"), specialTotalSatang: baht("500,000.00"), bidSatang: baht("2,200,000.00") });
    const irrigation = reductionRate({ centralTotalSatang: baht("3,109,714.96"), specialTotalSatang: baht("500,000.00"), bidSatang: baht("3,000,000.00") });
    expect(road.ok && road.rate.percentBp).toBe(939n);
    expect(irrigation.ok && irrigation.rate.percentBp).toBe(420n);
    // ตัดทิ้ง: 73,298.19 × 0.9061 = 66,415.4899 → 66,415.48
    expect(fmt((baht("73,298.19") * 9061n) / 10000n)).toBe("66415.48");
  });
});

const item = (id: string, centralBaht: string, extra: Partial<Extract<W651Row, { kind: "item" }>> = {}): W651Row => ({
  kind: "item",
  id,
  no: "",
  title: id,
  unit: "งาน",
  quantityMilli: 1000n,
  costSatang: null,
  factorTenThousandths: null,
  centralSatang: baht(centralBaht),
  special: false,
  ...extra
});

describe("การปฏิเสธ", () => {
  it("ไม่มีรายการ และราคาเสนอไม่เป็นบวก รายงานพร้อมกัน", () => {
    const outcome = reduceBoq({ rows: [{ kind: "group", id: "g", no: "1", title: "ก" }], bidSatang: 0n, southernBorder: false, receiverRowId: null });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.rejections).toEqual([{ reason: "no_items" }, { reason: "bid_not_positive" }]);
  });

  it("จำนวนและราคากลางเป็นศูนย์ รายงานครบทุกแถว ไม่หยุดที่แถวแรก", () => {
    const outcome = reduceBoq({
      rows: [item("a", "100.00", { quantityMilli: 0n }), item("b", "0.00"), item("c", "100.00", { quantityMilli: 0n })],
      bidSatang: baht("50.00"),
      southernBorder: false,
      receiverRowId: null
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.rejections).toEqual([
        { reason: "quantity_not_positive", rowId: "a" },
        { reason: "central_not_positive", rowId: "b" },
        { reason: "quantity_not_positive", rowId: "c" }
      ]);
    }
  });

  it("ทุกแถวเป็นค่าใช้จ่ายพิเศษ", () => {
    const outcome = reduceBoq({ rows: [item("a", "100.00", { special: true })], bidSatang: baht("50.00"), southernBorder: false, receiverRowId: null });
    expect(outcome).toEqual({ ok: false, rejections: [{ reason: "no_adjustable_amount" }] });
  });

  it("ราคาเสนอเท่ากับหรือต่ำกว่าค่าใช้จ่ายพิเศษ", () => {
    for (const bid of ["100.00", "90.00"]) {
      const outcome = reduceBoq({ rows: [item("a", "500.00"), item("s", "100.00", { special: true })], bidSatang: baht(bid), southernBorder: false, receiverRowId: null });
      expect(outcome).toEqual({ ok: false, rejections: [{ reason: "bid_not_above_special" }] });
    }
  });

  it("ราคาเสนอเท่ากับหรือสูงกว่าราคากลาง", () => {
    for (const bid of ["25,181,816.00", "25,181,816.01", "30,000,000.00"]) {
      expect(run({ bidSatang: baht(bid) })).toEqual({ ok: false, rejections: [{ reason: "bid_not_below_central" }] });
    }
  });

  it("แถวรับส่วนต่างเป็นแถวพิเศษ ไม่มีอยู่ หรือเป็นหัวข้อ", () => {
    for (const rowId of ["i23", "nope", "h111", "g1"]) {
      expect(run({ receiverRowId: rowId })).toEqual({ ok: false, rejections: [{ reason: "receiver_not_eligible", rowId }] });
    }
  });

  it("แถวรับส่วนต่างที่เล็กกว่าส่วนต่างติดลบ", () => {
    const outcome = reduceBoq({
      rows: [item("big", "1000.00"), item("tiny", "0.01")],
      bidSatang: baht("850.01"),
      southernBorder: false,
      receiverRowId: "tiny"
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.rejections).toEqual([{ reason: "receiver_would_not_be_positive", rowId: "tiny", wouldBeSatang: -9n }]);
    }
  });
});

describe("พฤติกรรมของแถวรับส่วนต่างและการตัดเศษ", () => {
  it("ผู้ใช้เลือกแผงกั้นห้องเป็นแถวรับส่วนต่างเอง", () => {
    const result = ok(run({ receiverRowId: "i09" }));
    expect(fmt(itemLine(result, "i09").reducedSatang)).toBe(money("4,955,560.80"));
    expect(fmt(itemLine(result, "i01").reducedSatang)).toBe(money("6,197,152.80"));
    expect(fmt(result.reducedTotalSatang)).toBe(money("24,800,000.00"));
    expect(result.receiverIsDefault).toBe(false);
    expect(result.receiverRowId).toBe("i09");
  });

  it("ราคากลางเท่ากันสองแถว แถวแรกรับ", () => {
    const result = ok(reduceBoq({ rows: [item("a", "100.00"), item("b", "100.00"), item("c", "50.00")], bidSatang: baht("200.00"), southernBorder: false, receiverRowId: null }));
    expect(result.receiverRowId).toBe("a");
  });

  it("ร้อยละเป็น 0.00 คำนวณต่อ ทุกแถวเท่าราคากลาง แถวรับลดลงเท่าส่วนต่าง", () => {
    const result = ok(reduceBoq({ rows: [item("a", "600,000.00"), item("b", "400,000.00")], bidSatang: baht("999,999.99"), southernBorder: false, receiverRowId: null }));
    expect(result.rate.percentBp).toBe(0n);
    expect(result.rate.multiplierBp).toBe(10000n);
    expect(fmt(itemLine(result, "a").reducedSatang)).toBe("599999.99");
    expect(fmt(itemLine(result, "b").reducedSatang)).toBe("400000.00");
    expect(result.reducedTotalSatang).toBe(baht("999,999.99"));
  });

  it("จำนวนทศนิยมให้ราคาต่อหน่วยตัดทิ้งถูก", () => {
    const result = ok(reduceBoq({
      rows: [item("a", "1,000,000.00", { quantityMilli: 5014600n }), item("b", "100.00", { quantityMilli: 1234n })],
      bidSatang: baht("1,000,100.00") - 1n,
      southernBorder: false,
      receiverRowId: "a"
    }));
    // 999,999.99 ÷ 5,014.6 = 199.4176… → 199.41 · 100.00 ÷ 1.234 = 81.0372… → 81.03
    expect(fmt(itemLine(result, "a").reducedSatang)).toBe("999999.99");
    expect(fmt(itemLine(result, "a").unitPriceSatang)).toBe("199.41");
    expect(fmt(itemLine(result, "b").unitPriceSatang)).toBe("81.03");
  });

  it("ชายแดนใต้ปัดครึ่งสตางค์ขึ้น", () => {
    expect(withSouthernUplift(10n)).toBe(11n);
    expect(withSouthernUplift(9n)).toBe(9n);
  });

  it("ไม่แปรผัน: 240 ชุดที่สร้างแบบกำหนดตายตัว ยอดรวมเท่าราคาเสนอเสมอ", () => {
    let seed = 20251926;
    const next = (limit: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % limit;
    };
    let checked = 0;
    for (let round = 0; round < 240; round += 1) {
      const rows: W651Row[] = [];
      const count = 1 + next(12);
      let groupNo = 0;
      for (let i = 0; i < count; i += 1) {
        if (next(4) === 0) {
          groupNo += 1;
          rows.push({ kind: "group", id: `g${i}`, no: String(groupNo), title: `กลุ่ม ${groupNo}` });
        } else if (next(5) === 0) {
          rows.push({ kind: "subgroup", id: `s${i}`, no: `${groupNo}.${i}`, title: `กลุ่มย่อย ${i}` });
        }
        rows.push({
          kind: "item",
          id: `i${i}`,
          no: "",
          title: `รายการ ${i}`,
          unit: "หน่วย",
          quantityMilli: BigInt(1 + next(500_000)),
          costSatang: null,
          factorTenThousandths: null,
          centralSatang: BigInt(1 + next(1_000_000_000)),
          special: next(6) === 0
        });
      }
      const items = rows.filter((row): row is Extract<W651Row, { kind: "item" }> => row.kind === "item");
      const southernBorder = next(2) === 0;
      const total = items.reduce((sum, one) => sum + (southernBorder ? withSouthernUplift(one.centralSatang) : one.centralSatang), 0n);
      const bidSatang = (total * BigInt(7000 + next(3000))) / 10000n;
      const outcome = reduceBoq({ rows, bidSatang, southernBorder, receiverRowId: null });
      if (!outcome.ok) continue;
      checked += 1;
      const result = outcome.result;
      const lines = result.lines.filter((line): line is Extract<ResultLine, { kind: "item" }> => line.kind === "item");
      expect(lines.reduce((sum, line) => sum + line.reducedSatang, 0n)).toBe(bidSatang);
      expect(result.reducedTotalSatang).toBe(bidSatang);
      for (const line of lines) {
        if (line.special) expect(line.reducedSatang).toBe(line.centralSatang);
        expect(line.reducedSatang > 0n).toBe(true);
      }
      // แถวรวมระดับกลุ่ม + รายการที่ไม่อยู่ในกลุ่มใด = ยอดรวม
      let outside = 0n;
      let inGroup = false;
      for (const row of result.lines) {
        if (row.kind === "group") inGroup = true;
        if (row.kind === "item" && !inGroup) outside += row.reducedSatang;
      }
      const groupTotals = result.lines.reduce((sum, line) => (line.kind === "subtotal" && line.level === "group" ? sum + line.reducedSatang : sum), 0n);
      expect(groupTotals + outside).toBe(bidSatang);
    }
    expect(checked).toBeGreaterThanOrEqual(200);
  });
});

describe("ตัวจัดรูป", () => {
  it("ร้อยละ ตัวคูณ และจำนวน", () => {
    expect(formatPercentBp(157n)).toBe("1.57");
    expect(formatPercentBp(5n)).toBe("0.05");
    expect(formatMultiplierBp(9843n)).toBe("0.9843");
    expect(formatMultiplierBp(10000n)).toBe("1.0000");
    expect(formatQuantityMilli(100000n)).toBe("100.00");
    expect(formatQuantityMilli(5014600n)).toBe("5,014.60");
    expect(formatQuantityMilli(1234n)).toBe("1.234");
  });
});

describe("ไฟล์ข้อมูล ว 651", () => {
  it("พกที่มาครบและประกาศว่ายังไม่มีผู้รับรอง", () => {
    expect(w651Source.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(w651Source.documentDateBE).toBe("2568-09-26");
    expect(w651Source.documentNumber).toBe("กค (กวจ) 0405.3/ว 651");
    expect(dataset.reviewedBy).toBeNull();
    expect(w651Examples).toHaveLength(4);
  });
});

describe("ข้อ 1.2.4 ราคากลางที่คำนวณใหม่", () => {
  const b = (raw: string) => baht(raw);
  const verdict = (bid: string, central: string, budget: string, negotiation: Parameters<typeof classifyRecalculatedCase>[0]["negotiation"] = { outcome: "not_yet" }) =>
    classifyRecalculatedCase({ winnerBidSatang: b(bid), newCentralSatang: b(central), budgetSatang: b(budget), negotiation });

  it("ค่าใดไม่เป็นบวก", () => {
    expect(verdict("0.00", "100.00", "100.00")).toEqual({ kind: "invalid", reason: "amount_not_positive" });
    expect(verdict("100.00", "0.00", "100.00")).toEqual({ kind: "invalid", reason: "amount_not_positive" });
    expect(verdict("100.00", "100.00", "0.00")).toEqual({ kind: "invalid", reason: "amount_not_positive" });
  });

  it("(1) ต่ำกว่าราคากลางใหม่และต่ำกว่าวงเงิน", () => {
    expect(verdict("90.00", "100.00", "95.00")).toEqual({ kind: "reduce_and_sign", clause: "1.2.4 (1)", follow: ["1.2.2", "1.2.3"], priceToUseSatang: b("90.00") });
  });

  it("(2) สูงกว่าทั้งสอง ยังไม่ต่อรอง", () => {
    expect(verdict("120.00", "100.00", "110.00")).toEqual({ kind: "negotiate", clause: "1.2.4 (2)" });
  });

  it("(2.3) ไม่ยอมลด", () => {
    expect(verdict("120.00", "100.00", "110.00", { outcome: "refused" })).toEqual({ kind: "cancel", clause: "1.2.4 (2.3)", because: "refused" });
  });

  it("ราคาหลังต่อรองไม่ต่ำกว่าราคาเดิม", () => {
    expect(verdict("120.00", "100.00", "110.00", { outcome: "reduced", negotiatedSatang: b("120.00") })).toEqual({ kind: "invalid", reason: "negotiated_not_lower_than_bid" });
  });

  it("(2.3) ลดแล้วยังสูงกว่าวงเงิน", () => {
    expect(verdict("120.00", "100.00", "110.00", { outcome: "reduced", negotiatedSatang: b("115.00") })).toEqual({ kind: "cancel", clause: "1.2.4 (2.3)", because: "still_above_budget" });
  });

  it("(2.1) ลดต่ำกว่าทั้งสอง", () => {
    expect(verdict("120.00", "100.00", "110.00", { outcome: "reduced", negotiatedSatang: b("95.00") })).toEqual({ kind: "reduce_and_sign", clause: "1.2.4 (2.1)", follow: ["1.2.2", "1.2.3"], priceToUseSatang: b("95.00") });
  });

  it("(2.2) ลดเท่ากับราคากลางและวงเงิน", () => {
    expect(verdict("120.00", "100.00", "100.00", { outcome: "reduced", negotiatedSatang: b("100.00") })).toEqual({ kind: "sign_without_reduction", clause: "1.2.4 (2.2)", follow: ["1.2.3"] });
  });

  it("กรณีผสมที่หนังสือไม่ได้กำหนด ไม่เดาว่าเป็นข้อใด", () => {
    expect(verdict("105.00", "110.00", "100.00")).toEqual({ kind: "not_specified", stage: "initial", versusCentral: "below", versusBudget: "above" });
    expect(verdict("105.00", "100.00", "110.00")).toEqual({ kind: "not_specified", stage: "initial", versusCentral: "above", versusBudget: "below" });
    expect(verdict("100.00", "100.00", "110.00")).toEqual({ kind: "not_specified", stage: "initial", versusCentral: "equal", versusBudget: "below" });
    expect(verdict("120.00", "100.00", "110.00", { outcome: "reduced", negotiatedSatang: b("100.00") })).toEqual({ kind: "not_specified", stage: "after_negotiation", versusCentral: "equal", versusBudget: "below" });
  });
});
