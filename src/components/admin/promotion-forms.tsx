"use client";

import { useActionState } from "react";
import {
  cancelPricePromotion,
  createPricePromotion,
  type PromotionFormState
} from "@/server/actions/admin-promotions";
import { PROMOTABLE_TARGETS, PROMOTION_LABEL_MAX, priceKeyLabel } from "@/lib/pricing";
import { Button } from "@/components/platform/button";
import { ThaiDateField } from "@/components/ui/thai-date-field";

const initial: PromotionFormState = { ok: true, message: "" };

/**
 * IP-085. ตั้งช่วงลดราคาใหม่ — วันที่ใช้ `ThaiDateField` (ส่ง ISO ผ่าน input hidden) ไม่ใช้ native date
 * input · ช่องราคาเป็น `type="text"` เพราะ `.admin-form` รองรับเฉพาะ text และ select · ชื่อที่พิมพ์คือ
 * ข้อความที่ลูกค้าเห็นข้างราคาที่ขีดฆ่า
 */
export function CreatePromotionForm() {
  const [state, formAction, pending] = useActionState(createPricePromotion, initial);

  return (
    <form action={formAction} className="admin-form" style={{ padding: 0 }}>
      <div className="admin-form__row">
        <label>
          <span>ใช้กับ</span>
          <select name="target" defaultValue={PROMOTABLE_TARGETS[0]}>
            {PROMOTABLE_TARGETS.map((target) => (
              <option key={target} value={target}>
                {priceKeyLabel[target]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>ราคาช่วงลด (บาท รวม VAT จำนวนเต็ม)</span>
          <input type="text" name="promo_price" inputMode="numeric" autoComplete="off" required />
        </label>
      </div>
      <label>
        <span>ชื่อช่วงลดราคา (ลูกค้าเห็นข้อความนี้)</span>
        <input type="text" name="label" maxLength={PROMOTION_LABEL_MAX} placeholder="เช่น ราคาช่วงสงกรานต์" required />
      </label>
      <div className="admin-form__row">
        <label>
          <span>วันเริ่ม</span>
          <ThaiDateField name="starts_on" ariaLabel="วันเริ่มช่วงลดราคา" />
        </label>
        <label>
          <span>วันสุดท้ายที่ยังลด</span>
          <ThaiDateField name="ends_on" ariaLabel="วันสุดท้ายของช่วงลดราคา" />
          <small>นับรวมวันนั้นทั้งวันตามเวลาไทย</small>
        </label>
      </div>
      <label>
        <span>เหตุผลของการตั้งช่วงลดราคา</span>
        <input type="text" name="reason" placeholder="เช่น แคมเปญช่วงสงกรานต์ตามที่ประชุมอนุมัติ" required minLength={4} />
      </label>
      <div className="admin-form__foot">
        <Button tone="primary" type="submit" disabled={pending}>
          ตั้งช่วงลดราคา
        </Button>
      </div>
      {state.message ? (
        <p className={state.ok ? "admin-form__ok" : "admin-form__error"} role="status">{state.message}</p>
      ) : null}
    </form>
  );
}

/** ยกเลิกหนึ่งช่วง — ไม่มีการแก้ ต้องยกเลิกแล้วตั้งใหม่ เหตุผลบังคับตามกติกาหลังบ้าน */
export function CancelPromotionForm({ id }: { id: string }) {
  const [state, formAction, pending] = useActionState(cancelPricePromotion, initial);

  return (
    <form action={formAction} className="admin-form" style={{ padding: 0 }}>
      <input type="hidden" name="id" value={id} />
      <label>
        <span>เหตุผลของการยกเลิก</span>
        <input type="text" name="reason" placeholder="เช่น ตั้งราคาช่วงลดผิด" required minLength={4} />
      </label>
      <div className="admin-form__foot">
        <Button tone="quiet" type="submit" disabled={pending}>
          ยกเลิกช่วงลดราคานี้
        </Button>
      </div>
      {state.message ? (
        <p className={state.ok ? "admin-form__ok" : "admin-form__error"} role="status">{state.message}</p>
      ) : null}
    </form>
  );
}
