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
 * ตัวที่มากับแพ็กเกจอ่านอีเมลจาก id_token และประกาศ issuer `https://access.line.me` ซึ่งตรงกับที่
 * migration 0007 เติมไว้ให้แถว LINE · คอลัมน์ `accounts.issuer` เป็น NOT NULL ผู้ให้บริการทุกตัว
 * ที่เปิดที่นี่จึงต้องประกาศ issuer ของตัวเอง ซึ่ง Google, LINE และ Apple ใน better-auth 1.7.1 ทำครบ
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
