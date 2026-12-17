"use server";

import { revalidatePath } from "next/cache";
import { resolvePlatformAdmin } from "@/server/platform-admin";
import { setPrice, type SetPriceResult } from "@/server/platform-pricing";

export type PriceFormState = { ok: boolean; message: string };

/**
 * IP-085. ตรวจสิทธิ์ซ้ำที่นี่แม้ layout จะกันแล้ว — server action เป็นประตูของตัวเอง ใครยิงตรงมาก็ถึง
 * ผู้ทำมาจาก session เท่านั้น · กติกาความสัมพันธ์ของราคา (ADR 0011) ตรวจใน `setPrice` ภายในล็อก
 */

type Refusal = Extract<SetPriceResult, { ok: false }>["reason"];

const REFUSAL_MESSAGE: Record<Refusal, string> = {
  reason_required: "ต้องระบุเหตุผลอย่างน้อย 4 ตัวอักษร",
  unknown_price: "ไม่รู้จักรายการราคานี้",
  unchanged: "ราคาเท่าเดิม ไม่มีอะไรต้องบันทึก",
  invalid_amount: "ราคาต้องเป็นจำนวนเต็ม 1 ถึง 1,000,000 บาท",
  day_pass_not_dearest_per_day:
    "บันทึกไม่ได้: บัตรรายวันต้องแพงต่อวันกว่ารายเดือน (ราคารายเดือนหาร 30) ตามที่ตัดสินไว้ใน ADR 0011 ถ้าจะขึ้นราคารายเดือน ให้ขึ้นราคาบัตรรายวันก่อน",
  yearly_not_cheaper_per_day: "บันทึกไม่ได้: รายปีต้องถูกต่อวันกว่ารายเดือน",
  yearly_not_below_twelve_months: "บันทึกไม่ได้: รายปีต้องถูกกว่าจ่ายรายเดือนสิบสองเดือน ไม่งั้นป้ายประหยัดจะติดลบ",
  price_book_incomplete: "ตารางราคาในฐานข้อมูลไม่ครบสามรายการ ต้องตรวจฐานข้อมูลก่อน",
  promotion_not_below_price:
    "บันทึกไม่ได้: มีช่วงลดราคาที่ยังไม่จบซึ่งราคาโปรไม่ต่ำกว่าราคาใหม่ ต้องยกเลิกช่วงลดราคานั้นก่อน"
};

/** ตัดช่องว่างและลูกน้ำ ต้องเหลือเลขล้วนไม่เกินเจ็ดหลัก — ไม่รับทศนิยม (ADR 0027 ข้อ 5) */
function parseAmount(raw: FormDataEntryValue | null): number | null {
  const text = String(raw ?? "").replace(/[\s,]/g, "");
  return /^\d{1,7}$/.test(text) ? Number(text) : null;
}

export async function savePrice(_previous: PriceFormState | undefined, formData: FormData): Promise<PriceFormState> {
  const auth = await resolvePlatformAdmin();
  if (!auth.ok) return { ok: false, message: "ไม่มีสิทธิ์ดำเนินการนี้" };

  const amountBaht = parseAmount(formData.get("amount"));
  if (amountBaht === null) return { ok: false, message: "ราคาต้องเป็นจำนวนเต็มบาท ไม่มีทศนิยม" };

  let result: SetPriceResult;
  try {
    result = await setPrice({
      key: String(formData.get("key") ?? "").trim(),
      amountBaht,
      reason: String(formData.get("reason") ?? ""),
      actorId: auth.admin.userId
    });
  } catch {
    return { ok: false, message: "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง" };
  }

  if (!result.ok) return { ok: false, message: REFUSAL_MESSAGE[result.reason] };

  revalidatePath("/pricing");
  revalidatePath("/admin/pricing");
  revalidatePath("/admin/audit");
  return { ok: true, message: "บันทึกแล้ว หน้าราคาแสดงราคาใหม่ทันที และเขียนบันทึกการเปลี่ยนแปลงไว้เรียบร้อย" };
}
