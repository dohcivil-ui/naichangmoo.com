import { readAppleSigningKey } from "@/server/apple-client-secret";

/**
 * ช่องทางเข้าสู่ระบบที่เปิดได้ และเปิดอยู่จริงตอนนี้
 *
 * **ช่องทางเปิดเมื่อมีค่าใน `.env` ครบเท่านั้น** ไม่มีธงเปิดปิดแยก · ค่าครบ = ปุ่มขึ้นและล็อกอินได้
 * ค่าขาด = ไม่มีปุ่ม และ better-auth ไม่รู้จักช่องทางนั้นเลย · ทั้ง `auth.ts` และหน้า `/sign-in`
 * อ่านจากฟังก์ชันนี้ตัวเดียว ปุ่มจึงไม่มีทางขึ้นสำหรับช่องทางที่เซิร์ฟเวอร์ยังไม่รับ
 *
 * Facebook ถอดออก 2026-12-17 ตามคำสั่งเจ้าของงาน · ลิงก์เพจ Facebook บนแถบบนเป็นช่องทางติดต่อ
 * คนละเรื่องกับการเข้าสู่ระบบ และยังอยู่ตามเดิม
 *
 * ลิงก์ทางอีเมล (magic link) ยังไม่เปิด — ดู `docs/plans/2026-12-17-magic-link-sign-in.md`
 */
export type SignInProviderId = "google" | "line" | "apple";

/** ลำดับบนหน้าเข้าสู่ระบบ */
export const signInProviderOrder: readonly SignInProviderId[] = ["google", "line", "apple"];

export const signInProviderLabel: Record<SignInProviderId, string> = {
  google: "เข้าสู่ระบบด้วย Google",
  line: "เข้าสู่ระบบด้วย LINE",
  apple: "เข้าสู่ระบบด้วย Apple"
};

type Env = Record<string, string | undefined>;

const filled = (value: string | undefined) => Boolean(value?.trim());

export function isSignInProviderConfigured(id: SignInProviderId, env: Env): boolean {
  switch (id) {
    case "google":
      return filled(env.GOOGLE_CLIENT_ID) && filled(env.GOOGLE_CLIENT_SECRET);
    case "line":
      return filled(env.LINE_CLIENT_ID) && filled(env.LINE_CLIENT_SECRET);
    case "apple":
      return readAppleSigningKey(env) !== null;
  }
}

export function configuredSignInProviders(env: Env = process.env): SignInProviderId[] {
  return signInProviderOrder.filter((id) => isSignInProviderConfigured(id, env));
}

/**
 * ปลายทางหลังล็อกอินต้องเป็น path ภายในเว็บเท่านั้น · `//evil.example` คือ URL ภายนอกในคราบ path
 * better-auth ตรวจ origin ซ้ำอีกชั้นอยู่แล้ว แต่หน้าเราไม่ควรส่งค่าที่รู้ว่าผิดต่อไปให้มันตัดสิน
 */
export function safeCallbackPath(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  return value;
}
