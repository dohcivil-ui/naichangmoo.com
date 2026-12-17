"use server";

import { revalidatePath } from "next/cache";
import { resolvePlatformAdmin } from "@/server/platform-admin";
import {
  cancelPromotion,
  createPromotion,
  type CancelPromotionResult,
  type CreatePromotionResult
} from "@/server/platform-pricing";

export type PromotionFormState = { ok: boolean; message: string };

/**
 * IP-085. ตรวจสิทธิ์ซ้ำที่นี่แม้ layout จะกันแล้ว — server action เป็นประตูของตัวเอง ใครยิงตรงมาก็ถึง
 * ผู้ทำมาจาก session เท่านั้น · ข้อห้ามช่วงซ้อนอยู่ทั้งใน `createPromotion` และที่ฐาน (ADR 0027)
 */

type Refusal = Extract<CreatePromotionResult, { ok: false }>["reason"] | Extract<CancelPromotionResult, { ok: false }>["reason"];

const REFUSAL_MESSAGE: Record<Refusal, string> = {
  reason_required: "ต้องระบุเหตุผลอย่างน้อย 4 ตัวอักษร",
  invalid_target: "ช่วงลดราคาตั้งได้กับสมาชิก VIP รายเดือนหรือรายปีเท่านั้น",
  target_not_supported: "ช่วงลดราคาตั้งได้กับสมาชิก VIP รายเดือนหรือรายปีเท่านั้น",
  invalid_label: "ต้องมีชื่อช่วงลดราคา ยาวไม่เกิน 60 ตัวอักษร",
  invalid_amount: "ราคาต้องเป็นจำนวนเต็ม 1 ถึง 1,000,000 บาท",
  invalid_window: "วันเริ่มและวันสิ้นสุดไม่ถูกต้อง วันสิ้นสุดต้องไม่ก่อนวันเริ่ม",
  starts_in_past: "วันเริ่มต้องเป็นวันนี้หรือหลังจากนี้",
  window_too_long: "ช่วงลดราคายาวได้ไม่เกิน 366 วัน",
  not_below_price: "ราคาช่วงลดต้องต่ำกว่าราคาปกติ",
  overlaps: "ช่วงนี้ซ้อนกับช่วงลดราคาอื่นของรายการเดียวกัน ต้องยกเลิกช่วงเดิมหรือเลือกวันใหม่",
  unknown_promotion: "ไม่พบช่วงลดราคานี้",
  already_cancelled: "ช่วงนี้ถูกยกเลิกไปแล้ว",
  already_ended: "ช่วงนี้จบไปแล้ว ไม่มีอะไรให้ยกเลิก"
};

/** แบบเดียวกับ `savePrice`: ตัดช่องว่างและลูกน้ำ ต้องเหลือเลขล้วนไม่เกินเจ็ดหลัก */
function parseAmount(raw: FormDataEntryValue | null): number | null {
  const text = String(raw ?? "").replace(/[\s,]/g, "");
  return /^\d{1,7}$/.test(text) ? Number(text) : null;
}

function revalidatePromotionSurfaces() {
  revalidatePath("/pricing");
  revalidatePath("/admin/promotions");
  revalidatePath("/admin/pricing");
  revalidatePath("/admin/audit");
}

export async function createPricePromotion(
  _previous: PromotionFormState | undefined,
  formData: FormData
): Promise<PromotionFormState> {
  const auth = await resolvePlatformAdmin();
  if (!auth.ok) return { ok: false, message: "ไม่มีสิทธิ์ดำเนินการนี้" };

  const promoPriceBaht = parseAmount(formData.get("promo_price"));
  if (promoPriceBaht === null) return { ok: false, message: "ราคาต้องเป็นจำนวนเต็มบาท ไม่มีทศนิยม" };

  let result: CreatePromotionResult;
  try {
    result = await createPromotion({
      target: String(formData.get("target") ?? "").trim(),
      label: String(formData.get("label") ?? ""),
      promoPriceBaht,
      startsOn: String(formData.get("starts_on") ?? "").trim(),
      endsOn: String(formData.get("ends_on") ?? "").trim(),
      reason: String(formData.get("reason") ?? ""),
      actorId: auth.admin.userId
    });
  } catch {
    return { ok: false, message: "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง" };
  }

  if (!result.ok) return { ok: false, message: REFUSAL_MESSAGE[result.reason] };

  revalidatePromotionSurfaces();
  return {
    ok: true,
    message: "ตั้งช่วงลดราคาแล้ว หน้าราคาจะแสดงเองเมื่อถึงวันเริ่ม และกลับเป็นราคาปกติเองเมื่อพ้นวันสิ้นสุด"
  };
}

export async function cancelPricePromotion(
  _previous: PromotionFormState | undefined,
  formData: FormData
): Promise<PromotionFormState> {
  const auth = await resolvePlatformAdmin();
  if (!auth.ok) return { ok: false, message: "ไม่มีสิทธิ์ดำเนินการนี้" };

  let result: CancelPromotionResult;
  try {
    result = await cancelPromotion({
      id: String(formData.get("id") ?? "").trim(),
      reason: String(formData.get("reason") ?? ""),
      actorId: auth.admin.userId
    });
  } catch {
    return { ok: false, message: "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง" };
  }

  if (!result.ok) return { ok: false, message: REFUSAL_MESSAGE[result.reason] };

  revalidatePromotionSurfaces();
  return { ok: true, message: "ยกเลิกแล้ว หน้าราคากลับเป็นราคาปกติทันที" };
}
