"use client";

import { useActionState } from "react";
import {
  grantAdministrator,
  revokeAdministrator,
  type AdministratorFormState
} from "@/server/actions/admin-administrators";
import { Button } from "@/components/platform/button";

const initial: AdministratorFormState = { ok: true, message: "" };

/**
 * IP-245. มอบสิทธิ์ผู้ดูแลให้สมาชิกที่เคยเข้าระบบแล้ว · ช่องอีเมลเป็น `type="text"` เพราะ `.admin-form`
 * รองรับเฉพาะ text และ select · เหตุผลบังคับตามกติกาหลังบ้านเดิม
 */
export function GrantAdministratorForm() {
  const [state, formAction, pending] = useActionState(grantAdministrator, initial);

  return (
    <form action={formAction} className="admin-form" style={{ padding: 0 }}>
      <label>
        <span>อีเมลของสมาชิก</span>
        <input type="text" name="email" inputMode="email" autoComplete="off" placeholder="อีเมลที่เขาใช้เข้าสู่ระบบ" required />
      </label>
      <label>
        <span>เหตุผลของการมอบสิทธิ์</span>
        <input type="text" name="reason" placeholder="เช่น ผู้ช่วยดูแลเนื้อหาหน้าราคา" required minLength={4} />
      </label>
      <div className="admin-form__foot">
        <Button tone="primary" type="submit" disabled={pending}>
          มอบสิทธิ์
        </Button>
      </div>
      {state.message ? (
        <p className={state.ok ? "admin-form__ok" : "admin-form__error"} role="status">{state.message}</p>
      ) : null}
    </form>
  );
}

/**
 * ถอนสิทธิ์ผู้ดูแลหนึ่งคน · การไม่แสดงฟอร์มนี้กับบัญชีตัวเองและผู้ดูแลคนสุดท้ายเป็นแค่ความสะดวก
 * ด่านจริงอยู่ที่เซิร์ฟเวอร์ภายในล็อก (ADR 0026)
 */
export function RevokeAdministratorForm({ userId }: { userId: string }) {
  const [state, formAction, pending] = useActionState(revokeAdministrator, initial);

  return (
    <form action={formAction} className="admin-form" style={{ padding: 0 }}>
      <input type="hidden" name="userId" value={userId} />
      <label>
        <span>เหตุผลของการถอนสิทธิ์</span>
        <input type="text" name="reason" placeholder="เช่น ย้ายไปทำงานอื่นแล้ว" required minLength={4} />
      </label>
      <div className="admin-form__foot">
        <Button tone="quiet" type="submit" disabled={pending}>
          ถอนสิทธิ์
        </Button>
      </div>
      {state.message ? (
        <p className={state.ok ? "admin-form__ok" : "admin-form__error"} role="status">{state.message}</p>
      ) : null}
    </form>
  );
}
