"use client";

import { useState } from "react";
import { Button } from "@/components/platform/button";
import { authClient } from "@/lib/auth-client";

export type SignInOption = { id: "google" | "line" | "apple"; label: string };

/**
 * ปุ่มของช่องทางที่เซิร์ฟเวอร์บอกว่าเปิดอยู่ — หน้า `/sign-in` ส่งรายการมาให้ ปุ่มนี้ไม่ตัดสินเอง
 *
 * กดแล้วพาไปหน้าของผู้ให้บริการ (Google, LINE หรือ Apple) ครั้งแรกระบบสร้างบัญชีให้เอง
 * ครั้งต่อไปเป็นการเข้าสู่ระบบ · ระหว่างรอเปลี่ยนหน้าปุ่มทุกปุ่มปิด กันกดซ้ำสองช่องทาง
 */
export function SignInOptions({ options, callbackURL }: { options: SignInOption[]; callbackURL: string }) {
  const [pending, setPending] = useState<SignInOption["id"] | null>(null);
  const [failed, setFailed] = useState(false);

  async function start(id: SignInOption["id"]) {
    setPending(id);
    setFailed(false);
    const result = await authClient.signIn.social({ provider: id, callbackURL });
    if (result?.error) {
      setPending(null);
      setFailed(true);
    }
  }

  return (
    <div className="sign-in-page__options">
      {options.map((option) => (
        <Button
          key={option.id}
          tone="ink"
          block
          pending={pending === option.id}
          pendingLabel="กำลังพาไปหน้าเข้าสู่ระบบ"
          disabled={pending !== null && pending !== option.id}
          onClick={() => start(option.id)}
        >
          {option.label}
        </Button>
      ))}
      {failed ? <p role="alert">เปิดหน้าเข้าสู่ระบบไม่สำเร็จ ลองอีกครั้ง หรือเลือกช่องทางอื่น</p> : null}
    </div>
  );
}
