"use server";

import { revalidatePath } from "next/cache";
import {
  grantPlatformAdministrator,
  resolvePlatformAdmin,
  revokePlatformAdministrator,
  type GrantResult,
  type RevokeResult
} from "@/server/platform-admin";

export type AdministratorFormState = { ok: boolean; message: string };

/**
 * IP-245. ตรวจสิทธิ์ซ้ำที่นี่แม้ layout จะกันแล้ว — server action เป็นประตูของตัวเอง ใครยิงตรงมาก็ถึง
 * ผู้ทำมาจาก session เท่านั้น ไม่รับจากฟอร์ม · ด่านจริงของการถอนตัวเองและคนสุดท้ายอยู่ใน
 * `revokePlatformAdministrator` ภายในล็อก (ADR 0026) ไม่ใช่ที่หน้าจอ
 */

type Refusal = Extract<GrantResult, { ok: false }>["reason"] | Extract<RevokeResult, { ok: false }>["reason"];

const REFUSAL_MESSAGE: Record<Refusal, string> = {
  invalid_email: "อีเมลไม่ถูกรูปแบบ",
  reason_required: "ต้องระบุเหตุผลอย่างน้อย 4 ตัวอักษร",
  unknown_user: "ไม่พบสมาชิกที่ใช้อีเมลนี้ ต้องให้เขาเข้าสู่ระบบอย่างน้อยหนึ่งครั้งก่อน",
  ambiguous_email: "มีสมาชิกมากกว่าหนึ่งบัญชีใช้อีเมลนี้ จึงยังมอบสิทธิ์ไม่ได้",
  already_an_administrator: "บัญชีนี้เป็นผู้ดูแลอยู่แล้ว",
  actor_not_an_administrator: "สิทธิ์ของคุณถูกถอนไปแล้ว จึงทำรายการนี้ไม่ได้",
  not_an_administrator: "บัญชีนี้ไม่ได้เป็นผู้ดูแลอยู่แล้ว",
  last_administrator: "ถอนไม่ได้ เพราะเป็นผู้ดูแลคนสุดท้าย ต้องมอบสิทธิ์ให้อีกคนก่อน",
  cannot_revoke_self: "ถอนสิทธิ์ของตัวเองไม่ได้ ต้องให้ผู้ดูแลอีกคนเป็นคนถอน"
};

function revalidateAdministratorSurfaces() {
  revalidatePath("/admin/administrators");
  revalidatePath("/admin");
  revalidatePath("/admin/audit");
}

export async function grantAdministrator(
  _previous: AdministratorFormState | undefined,
  formData: FormData
): Promise<AdministratorFormState> {
  const auth = await resolvePlatformAdmin();
  if (!auth.ok) return { ok: false, message: "ไม่มีสิทธิ์ดำเนินการนี้" };

  const email = String(formData.get("email") ?? "");
  const reason = String(formData.get("reason") ?? "");

  let result: GrantResult;
  try {
    result = await grantPlatformAdministrator({ email, grantedBy: auth.admin.userId, note: reason });
  } catch {
    return { ok: false, message: "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง" };
  }

  if (!result.ok) return { ok: false, message: REFUSAL_MESSAGE[result.reason] };

  revalidateAdministratorSurfaces();
  return {
    ok: true,
    message: `มอบสิทธิ์ให้ ${result.name} (${result.email}) แล้ว และเขียนบันทึกการเปลี่ยนแปลงไว้เรียบร้อย`
  };
}

export async function revokeAdministrator(
  _previous: AdministratorFormState | undefined,
  formData: FormData
): Promise<AdministratorFormState> {
  const auth = await resolvePlatformAdmin();
  if (!auth.ok) return { ok: false, message: "ไม่มีสิทธิ์ดำเนินการนี้" };

  const userId = String(formData.get("userId") ?? "").trim();
  const reason = String(formData.get("reason") ?? "");

  let result: RevokeResult;
  try {
    result = await revokePlatformAdministrator({ userId, revokedBy: auth.admin.userId, note: reason });
  } catch {
    return { ok: false, message: "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง" };
  }

  if (!result.ok) return { ok: false, message: REFUSAL_MESSAGE[result.reason] };

  revalidateAdministratorSurfaces();
  return { ok: true, message: "ถอนสิทธิ์แล้ว แถวเดิมยังเก็บไว้เป็นประวัติ" };
}
