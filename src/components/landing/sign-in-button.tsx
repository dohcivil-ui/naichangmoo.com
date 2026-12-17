"use client";

import { useState } from "react";
import { Button, type Size, type Tone } from "@/components/platform/button";
import { getLoginInteractionContract } from "@/lib/landing-interactions";

/**
 * `label` เปลี่ยนได้เฉพาะคำบนปุ่ม ไม่เปลี่ยนสิ่งที่ปุ่มทำ
 *
 * ปุ่มนี้พาไปหน้า `/sign-in` เสมอ (2026-12-17) หน้านั้นถามเซิร์ฟเวอร์ว่าช่องทางไหนเปิดอยู่
 * (Google, LINE, Apple) แล้วแสดงเฉพาะช่องทางนั้น · ทุกช่องทางสร้างบัญชีให้เองในครั้งแรก
 * การสมัครสมาชิกกับการเข้าสู่ระบบจึงเป็นปุ่มเดียวกัน ไม่มีปุ่ม "สมัครสมาชิก" แยกอีกต่อไป
 *
 * **คำที่ส่งเข้ามาต้องมาจากผืนออกแบบหรือ `docs/rules/copy-th.md` เท่านั้น ห้ามแต่งเอง**
 */
export function SignInButton({
  callbackURL,
  tone = "ink",
  size,
  label
}: { callbackURL?: string; tone?: Tone; size?: Size; label?: string } = {}) {
  const [notice, setNotice] = useState("");
  const authEnabled = process.env.NEXT_PUBLIC_AUTH_ENABLED === "true";
  const contract = getLoginInteractionContract(authEnabled, callbackURL);

  if (contract.kind === "preview_notice") {
    return (
      <div className="sign-in-preview">
        <Button tone={tone} size={size} onClick={() => setNotice(contract.notice)}>{label ?? contract.label}</Button>
        {notice ? <span role="status">{notice}</span> : null}
      </div>
    );
  }

  return (
    <Button tone={tone} size={size} href={contract.href}>
      {label ?? contract.label}
    </Button>
  );
}
