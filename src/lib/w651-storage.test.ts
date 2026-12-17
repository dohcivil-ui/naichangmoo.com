import { describe, expect, it } from "vitest";
import { MAX_ROWS } from "./w651-input";
import {
  BOQ_REDUCTION_SCHEMA_VERSION,
  parseBoqReduction,
  serialiseBoqReduction,
  type BoqReductionSnapshot
} from "./w651-storage";

const snapshot: BoqReductionSnapshot = {
  project: { name: "อาคารสำนักงาน", agency: "กรมกอไก่", contractor: "หจก. ตัวอย่าง", budget: "27,000,000.00" },
  bid: "24,800,000.00",
  southernBorder: true,
  receiverRowId: "r2",
  rows: [
    { id: "r1", kind: "group", no: "1", title: "งานก่อสร้างอาคาร", unit: "", quantity: "", cost: "", factor: "", central: "", special: false },
    { id: "r2", kind: "item", no: "", title: "เสาเหล็กกล่อง", unit: "ท่อน", quantity: "100", cost: "5,000,000", factor: "1.2592", central: "", special: false },
    { id: "r3", kind: "item", no: "3.1", title: "ค่าใช้จ่ายพิเศษ", unit: "งาน", quantity: "1", cost: "", factor: "", central: "ผิด", special: true }
  ],
  recalculated: { newCentral: "25,000,000.00", budget: "27,000,000.00", outcome: "reduced", negotiated: "24,000,000" }
};

const withRaw = (mutate: (value: Record<string, unknown>) => void) => {
  const value = JSON.parse(serialiseBoqReduction(snapshot)) as Record<string, unknown>;
  mutate(value);
  return JSON.stringify(value);
};

describe("ที่เก็บงานปรับลดราคา BOQ", () => {
  it("ไปกลับได้ค่าเดิม รวมช่องที่ผู้ใช้พิมพ์ผิด", () => {
    expect(parseBoqReduction(serialiseBoqReduction(snapshot))).toEqual(snapshot);
  });

  it("JSON เสีย ว่าง หรือรุ่นอื่น คืน null ไม่โยน", () => {
    expect(parseBoqReduction(null)).toBeNull();
    expect(parseBoqReduction("")).toBeNull();
    expect(parseBoqReduction("{ไม่ใช่ json")).toBeNull();
    expect(parseBoqReduction("[]")).toBeNull();
    expect(parseBoqReduction(withRaw((value) => (value.schemaVersion = BOQ_REDUCTION_SCHEMA_VERSION + 1)))).toBeNull();
  });

  it("แถวชนิดไม่รู้จัก ไม่มี id หรือเกินเพดาน คืน null", () => {
    expect(parseBoqReduction(withRaw((value) => ((value.rows as Record<string, unknown>[])[0]!.kind = "total")))).toBeNull();
    expect(parseBoqReduction(withRaw((value) => ((value.rows as Record<string, unknown>[])[0]!.id = "")))).toBeNull();
    expect(parseBoqReduction(withRaw((value) => (value.rows = "rows")))).toBeNull();
    const many = Array.from({ length: MAX_ROWS + 1 }, (_, i) => ({ id: `r${i}`, kind: "heading" }));
    expect(parseBoqReduction(withRaw((value) => (value.rows = many)))).toBeNull();
  });

  it("ช่องที่รูปร่างเพี้ยนตกไปเป็นค่าตั้งต้นของช่องนั้น", () => {
    const parsed = parseBoqReduction(
      withRaw((value) => {
        (value.rows as Record<string, unknown>[])[1]!.special = "yes";
        (value.rows as Record<string, unknown>[])[1]!.quantity = 100;
        value.southernBorder = "true";
        value.receiverRowId = 5;
        value.project = null;
        value.recalculated = { outcome: "won" };
      })
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows[1]?.special).toBe(false);
    expect(parsed?.rows[1]?.quantity).toBe("");
    expect(parsed?.southernBorder).toBe(false);
    expect(parsed?.receiverRowId).toBeNull();
    expect(parsed?.project).toEqual({ name: "", agency: "", contractor: "", budget: "" });
    expect(parsed?.recalculated).toEqual({ newCentral: "", budget: "", outcome: "not_yet", negotiated: "" });
  });
});
