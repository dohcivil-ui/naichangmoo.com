"use client";

import { useActionState } from "react";
import { savePrice, type PriceFormState } from "@/server/actions/admin-pricing";
import type { PriceKey } from "@/lib/pricing";
import { Button } from "@/components/platform/button";

const initial: PriceFormState = { ok: true, message: "" };

/**
 * IP-085. ฟอร์มหนึ่งราคา: ราคาใหม่เป็นจำนวนเต็มบาท + เหตุผล · ช่องราคาเป็น `type="text"` เพราะ
 * `.admin-form` รองรับเฉพาะ text และ select · ค่าตั้งต้นเป็นตัวเลขล้วน ไม่จัดรูปเป็นเงิน
 */
export function PriceForm({ priceKey, amountBaht }: { priceKey: PriceKey; amountBaht: number }) {
  const [state, formAction, pending] = useActionState(savePrice, initial);

  return (
    <form action={formAction} className="admin-form" style={{ padding: 0 }}>
      <input type="hidden" name="key" value={priceKey} />
      <label>
        <span>ราคาใหม่ (บาท รวม VAT จำนวนเต็ม)</span>
        <input type="text" name="amount" inputMode="numeric" autoComplete="off" defaultValue={String(amountBaht)} required />
      </label>
      <label>
        <span>เหตุผลของการแก้ครั้งนี้</span>
        <input type="text" name="reason" placeholder="เช่น ปรับราคาตามที่ประชุมอนุมัติ" required minLength={4} />
      </label>
      <div className="admin-form__foot">
        <Button tone="primary" type="submit" disabled={pending}>
          บันทึกราคา
        </Button>
      </div>
      {state.message ? (
        <p className={state.ok ? "admin-form__ok" : "admin-form__error"} role="status">{state.message}</p>
      ) : null}
    </form>
  );
}
