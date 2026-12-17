import { describe, expect, it } from "vitest";
import { configuredSignInProviders, safeCallbackPath } from "@/server/sign-in-providers";

const google = { GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: "gs" };
const line = { LINE_CLIENT_ID: "l", LINE_CLIENT_SECRET: "ls" };
const apple = { APPLE_CLIENT_ID: "a", APPLE_TEAM_ID: "t", APPLE_KEY_ID: "k", APPLE_PRIVATE_KEY: "p" };

describe("ช่องทางเข้าสู่ระบบเปิดตามค่าใน .env", () => {
  it("ไม่มีค่าเลย = ไม่มีช่องทาง", () => {
    expect(configuredSignInProviders({})).toEqual([]);
  });

  it("เปิดเฉพาะช่องทางที่ค่าครบ และเรียงตามลำดับเดิมเสมอ", () => {
    expect(configuredSignInProviders({ ...apple, ...google })).toEqual(["google", "apple"]);
    expect(configuredSignInProviders({ ...google, ...line, ...apple })).toEqual(["google", "line", "apple"]);
  });

  it("ค่าครึ่งเดียวหรือช่องว่าง ไม่นับว่าตั้งค่าแล้ว", () => {
    expect(configuredSignInProviders({ LINE_CLIENT_ID: "l" })).toEqual([]);
    expect(configuredSignInProviders({ GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: "  " })).toEqual([]);
    expect(configuredSignInProviders({ ...apple, APPLE_KEY_ID: "" })).toEqual([]);
  });

  it("Facebook ไม่ใช่ช่องทางเข้าสู่ระบบแล้ว แม้จะมีค่าค้างอยู่", () => {
    expect(configuredSignInProviders({ FACEBOOK_CLIENT_ID: "f", FACEBOOK_CLIENT_SECRET: "fs" })).toEqual([]);
  });
});

describe("ปลายทางหลังเข้าสู่ระบบ", () => {
  it("รับเฉพาะ path ภายในเว็บ", () => {
    expect(safeCallbackPath("/apps/estimeter", "/")).toBe("/apps/estimeter");
    expect(safeCallbackPath("/account?tab=1", "/")).toBe("/account?tab=1");
  });

  it("URL ภายนอกและ path ที่หลอกเป็นภายนอก ถูกแทนด้วยค่าตั้งต้น", () => {
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", ""]) {
      expect(safeCallbackPath(bad, "/")).toBe("/");
    }
    expect(safeCallbackPath(undefined, "/apps")).toBe("/apps");
  });
});
