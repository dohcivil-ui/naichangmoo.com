import { createPrivateKey, sign } from "node:crypto";

/**
 * Client secret ของ Sign in with Apple ที่ต่ออายุตัวเอง
 *
 * Apple ไม่ให้ client secret แบบข้อความคงที่ ต้องเป็น JWT ที่เราเซ็นเองด้วยกุญแจ `.p8`
 * และ JWT นั้นมีอายุได้ไม่เกิน 6 เดือน (15,777,000 วินาที) · ถ้าเก็บ JWT สำเร็จรูปไว้ใน `.env`
 * จะมีวันหนึ่งที่ล็อกอินด้วย Apple พังเงียบ ๆ เพราะไม่มีใครจำได้ว่าต้องสร้างใหม่
 *
 * ไฟล์นี้จึงเก็บแค่กุญแจ แล้วสร้าง JWT ให้ตอนที่ better-auth ขอใช้จริง และสร้างใหม่ก่อนหมดอายุ
 * ไม่ต้องพึ่งการ restart · ใช้ได้เพราะ better-auth 1.7 ส่ง object ตั้งค่าตัวเดิมเข้าไปในผู้ให้บริการ
 * Apple และอ่าน `options.clientSecret` ใหม่ทุกครั้งที่แลก token · สมมติฐานข้อนี้มีเทสต์เฝ้าอยู่ที่
 * `apple-client-secret.test.ts` ถ้าอัปเกรด better-auth แล้วมันเปลี่ยน เทสต์จะแดงก่อนถึงผู้ใช้
 */

export type AppleSigningKey = {
  /** Services ID ที่ตั้งใน Apple Developer (ไม่ใช่ App ID) เช่น com.naichangmoo.web */
  clientId: string;
  /** Team ID 10 ตัวอักษร มุมขวาบนของ Apple Developer */
  teamId: string;
  /** Key ID ของกุญแจ Sign in with Apple */
  keyId: string;
  /** เนื้อไฟล์ `.p8` แบบ PEM */
  privateKey: string;
};

const APPLE_AUDIENCE = "https://appleid.apple.com";

/** Apple ยอมสูงสุด 15,777,000 วินาที · ใช้ 150 วันให้ห่างจากเพดาน */
export const APPLE_SECRET_LIFETIME_SECONDS = 150 * 24 * 60 * 60;

/** สร้างใหม่เมื่อเหลืออายุน้อยกว่า 30 วัน ไม่รอจนวินาทีสุดท้าย */
export const APPLE_SECRET_RENEW_BEFORE_SECONDS = 30 * 24 * 60 * 60;

type Env = Record<string, string | undefined>;

/**
 * อ่านกุญแจ Apple จากตัวแปรแวดล้อม · ขาดตัวใดตัวหนึ่ง = ยังไม่ได้ตั้งค่า (null) ไม่ใช่ error
 *
 * `APPLE_PRIVATE_KEY` รับได้ทั้ง PEM หลายบรรทัด และแบบบรรทัดเดียวที่ขึ้นบรรทัดด้วย `\n`
 * เพราะไฟล์ `.env` ใส่ค่าหลายบรรทัดได้ไม่สะดวก
 */
export function readAppleSigningKey(env: Env): AppleSigningKey | null {
  const clientId = env.APPLE_CLIENT_ID?.trim();
  const teamId = env.APPLE_TEAM_ID?.trim();
  const keyId = env.APPLE_KEY_ID?.trim();
  const privateKey = env.APPLE_PRIVATE_KEY?.trim().replace(/\\n/g, "\n");
  if (!clientId || !teamId || !keyId || !privateKey) return null;
  return { clientId, teamId, keyId, privateKey };
}

const base64url = (value: Buffer | string) => Buffer.from(value).toString("base64url");

/** เซ็น JWT ES256 ตามที่ Apple กำหนด · `nowSeconds` รับเข้ามาเพื่อให้เทสต์คุมเวลาได้ */
export function createAppleClientSecret(key: AppleSigningKey, nowSeconds: number): { token: string; expiresAt: number } {
  const expiresAt = nowSeconds + APPLE_SECRET_LIFETIME_SECONDS;
  const header = base64url(JSON.stringify({ alg: "ES256", kid: key.keyId }));
  const payload = base64url(JSON.stringify({ iss: key.teamId, iat: nowSeconds, exp: expiresAt, aud: APPLE_AUDIENCE, sub: key.clientId }));
  const signingInput = `${header}.${payload}`;
  /* ES256 ใน JWT ต้องเป็นลายเซ็นแบบ r||s 64 ไบต์ ไม่ใช่ DER ที่ node ให้มาเป็นค่าตั้งต้น */
  const signature = sign("sha256", Buffer.from(signingInput), { key: createPrivateKey(key.privateKey), dsaEncoding: "ieee-p1363" });
  return { token: `${signingInput}.${base64url(signature)}`, expiresAt };
}

/**
 * คืนฟังก์ชันที่ให้ client secret ที่ยังใช้ได้เสมอ · เก็บตัวเดิมไว้ใช้ซ้ำ และสร้างใหม่เมื่อใกล้หมดอายุ
 *
 * กุญแจผิดรูปแบบจะ throw ตั้งแต่ครั้งแรกที่ถูกเรียก (ตอนมีคนกดล็อกอินด้วย Apple) ไม่ใช่ตอนเริ่มเว็บ
 * เพื่อให้ค่า Apple ที่กรอกผิดไม่ทำให้ทั้งเว็บและการล็อกอินช่องทางอื่นล่มไปด้วย
 */
export function appleClientSecretSource(key: AppleSigningKey, clock: () => number = () => Math.floor(Date.now() / 1000)) {
  let current: { token: string; expiresAt: number } | null = null;
  return () => {
    const now = clock();
    if (!current || current.expiresAt - now < APPLE_SECRET_RENEW_BEFORE_SECONDS) {
      current = createAppleClientSecret(key, now);
    }
    return current.token;
  };
}
