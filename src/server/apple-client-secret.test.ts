import { generateKeyPairSync, verify } from "node:crypto";
import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import {
  APPLE_SECRET_LIFETIME_SECONDS,
  APPLE_SECRET_RENEW_BEFORE_SECONDS,
  appleClientSecretSource,
  createAppleClientSecret,
  readAppleSigningKey,
  type AppleSigningKey
} from "@/server/apple-client-secret";

/** กุญแจทดสอบที่สร้างใหม่ทุกรอบ · ไม่ใช่กุญแจจริงของใคร และไม่มีกุญแจจริงอยู่ในเรพอ */
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const key: AppleSigningKey = {
  clientId: "com.example.web",
  teamId: "TEAM123456",
  keyId: "KEY1234567",
  privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString()
};

const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

describe("client secret ของ Apple", () => {
  it("เป็น JWT ES256 ที่มีหัวและเนื้อตามที่ Apple กำหนด และเซ็นถูกกุญแจ", () => {
    const now = 1_800_000_000;
    const { token, expiresAt } = createAppleClientSecret(key, now);
    const [header, payload, signature] = token.split(".");

    expect(decode(header)).toEqual({ alg: "ES256", kid: key.keyId });
    expect(decode(payload)).toEqual({ iss: key.teamId, iat: now, exp: now + APPLE_SECRET_LIFETIME_SECONDS, aud: "https://appleid.apple.com", sub: key.clientId });
    expect(expiresAt).toBe(now + APPLE_SECRET_LIFETIME_SECONDS);
    /* ลายเซ็นแบบ r||s ยาว 64 ไบต์ ถ้าหลุดเป็น DER Apple จะปฏิเสธ */
    expect(Buffer.from(signature, "base64url")).toHaveLength(64);
    expect(verify("sha256", Buffer.from(`${header}.${payload}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))).toBe(true);
  });

  it("อายุไม่เกินเพดานของ Apple (15,777,000 วินาที)", () => {
    expect(APPLE_SECRET_LIFETIME_SECONDS).toBeLessThan(15_777_000);
  });

  it("ใช้ตัวเดิมซ้ำระหว่างที่ยังไม่ใกล้หมดอายุ และสร้างใหม่ก่อนหมด โดยไม่ต้อง restart", () => {
    let now = 1_800_000_000;
    const secret = appleClientSecretSource(key, () => now);
    const first = secret();

    now += APPLE_SECRET_LIFETIME_SECONDS - APPLE_SECRET_RENEW_BEFORE_SECONDS - 60;
    expect(secret()).toBe(first);

    now += 120;
    const renewed = secret();
    expect(renewed).not.toBe(first);
    expect(decode(renewed.split(".")[1]).exp).toBe(now + APPLE_SECRET_LIFETIME_SECONDS);
  });

  it("ค่าใน .env ขาดตัวใดตัวหนึ่ง = ยังไม่ได้ตั้งค่า ไม่ใช่ error", () => {
    const full = { APPLE_CLIENT_ID: "a", APPLE_TEAM_ID: "b", APPLE_KEY_ID: "c", APPLE_PRIVATE_KEY: "d" };
    expect(readAppleSigningKey(full)).not.toBeNull();
    for (const missing of Object.keys(full)) {
      expect(readAppleSigningKey({ ...full, [missing]: " " })).toBeNull();
    }
  });

  it("รับกุญแจแบบบรรทัดเดียวที่ขึ้นบรรทัดด้วย \\n ได้", () => {
    const oneLine = key.privateKey.trim().replace(/\n/g, "\\n");
    const read = readAppleSigningKey({ APPLE_CLIENT_ID: key.clientId, APPLE_TEAM_ID: key.teamId, APPLE_KEY_ID: key.keyId, APPLE_PRIVATE_KEY: oneLine });
    expect(read?.privateKey).toBe(key.privateKey.trim());
    expect(() => createAppleClientSecret(read as AppleSigningKey, 1)).not.toThrow();
  });
});

/**
 * **สมมติฐานที่ auth.ts พิงอยู่** — better-auth ต้องอ่าน `clientSecret` จาก object ตั้งค่าตัวเดิม
 * ทุกครั้งที่ใช้ ไม่ใช่คัดค่าไปเก็บครั้งเดียวตอนเริ่ม · ถ้าวันหนึ่งอัปเกรดแล้วมันคัดค่าไปเก็บ
 * getter จะถูกอ่านครั้งเดียว secret จะหมดอายุใน 150 วัน และล็อกอินด้วย Apple จะพังเงียบ ๆ
 * เทสต์นี้มีไว้ให้แดงในวันอัปเกรด ไม่ใช่ในวันที่ผู้ใช้กดแล้วเข้าไม่ได้
 */
describe("better-auth อ่าน clientSecret ของ Apple ใหม่ทุกครั้ง", () => {
  it("getter ถูกเรียกซ้ำทุกครั้งที่สร้างลิงก์เข้าสู่ระบบ", async () => {
    let reads = 0;
    const auth = betterAuth({
      baseURL: "http://localhost:3000",
      secret: "test-secret-that-is-long-enough-for-better-auth-0123456789",
      socialProviders: {
        apple: {
          clientId: "com.example.web",
          get clientSecret() {
            reads += 1;
            return `secret-${reads}`;
          }
        }
      }
    });
    const context = await auth.$context;
    const apple = context.socialProviders.find((provider) => provider.id === "apple");
    expect(apple).toBeDefined();

    const before = reads;
    await apple!.createAuthorizationURL({ state: "s1", codeVerifier: "v".repeat(43), redirectURI: "http://localhost:3000/api/auth/callback/apple" });
    const afterFirst = reads;
    await apple!.createAuthorizationURL({ state: "s2", codeVerifier: "v".repeat(43), redirectURI: "http://localhost:3000/api/auth/callback/apple" });

    expect(afterFirst).toBeGreaterThan(before);
    expect(reads).toBeGreaterThan(afterFirst);
  });
});
