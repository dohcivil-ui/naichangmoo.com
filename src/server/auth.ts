import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { getDb } from "@/db";
import * as dbSchema from "@/db/schema";
import { appleClientSecretSource, readAppleSigningKey } from "@/server/apple-client-secret";
import { isSignInProviderConfigured } from "@/server/sign-in-providers";

/**
 * ช่องทางเข้าสู่ระบบเปิดตามค่าใน `.env` เท่านั้น — กติกาอยู่ที่ `sign-in-providers.ts`
 *
 * **LINE ใช้ผู้ให้บริการที่มากับ better-auth ไม่ใช่ genericOAuth แล้ว (2026-12-17)**
 * ตัวที่มากับแพ็กเกจอ่านอีเมลจาก id_token
 *
 * **better-auth 1.7.7 (2026-12-17)** ค้นสมาชิกด้วย provider_id + account_id และไม่เขียน `accounts.issuer`
 * แล้ว migration 0018 จึงปลด NOT NULL ของคอลัมน์นั้น · ทดสอบกับสำเนาฐานข้อมูลจริงแล้วว่าสมาชิกใหม่
 * สมัครด้วย Google ได้ และสมาชิกเดิมที่สมัครตอน 1.7.1 ยังเข้าได้ · อย่าลดกลับเป็น 1.7.1 โดยไม่อ่าน
 * หัวข้อ "ถอยกลับ" ใน `docs/plans/2026-12-17-magic-link-sign-in.md` ก่อน
 */
const env = process.env;
const appleKey = readAppleSigningKey(env);
const appleSecret = appleKey ? appleClientSecretSource(appleKey) : null;

export const auth = betterAuth({
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(getDb(), {
    provider: "pg",
    schema: {
      ...dbSchema.schema,
      user: dbSchema.users,
      session: dbSchema.sessions,
      account: dbSchema.accounts,
      verification: dbSchema.verifications
    }
  }),
  /* Apple ส่งผลกลับมาเป็น form POST จากโดเมนของ Apple เอง จึงต้องเชื่อ origin นั้น
     เฉพาะเมื่อเปิด Apple ไว้ ไม่เปิดกว้างไว้ล่วงหน้า */
  trustedOrigins: appleKey ? ["https://appleid.apple.com"] : [],
  socialProviders: {
    ...(isSignInProviderConfigured("google", env) ? {
      google: { clientId: env.GOOGLE_CLIENT_ID as string, clientSecret: env.GOOGLE_CLIENT_SECRET as string, prompt: "select_account" as const }
    } : {}),
    ...(isSignInProviderConfigured("line", env) ? {
      line: { clientId: env.LINE_CLIENT_ID as string, clientSecret: env.LINE_CLIENT_SECRET as string }
    } : {}),
    ...(appleKey && appleSecret ? {
      apple: {
        clientId: appleKey.clientId,
        /* getter ไม่ใช่ค่าคงที่ — JWT ของ Apple หมดอายุ จึงต้องถามใหม่ทุกครั้งที่ใช้ (apple-client-secret.ts) */
        get clientSecret() {
          return appleSecret();
        }
      }
    } : {})
  },
  plugins: [nextCookies()]
});
