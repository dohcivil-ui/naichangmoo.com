import { describe, expect, it } from "vitest";
import { decidePublicAppDoor } from "./public-app-door";

describe("decidePublicAppDoor", () => {
  it("ปิดประตูเฉพาะเมื่อทะเบียนบอกว่าประกาศแล้วแต่ยังเตรียมระบบ", () => {
    expect(decidePublicAppDoor("preparing")).toBe("preparing");
  });

  it("เปิดเมื่อทะเบียนบอกว่าเปิดใช้", () => {
    expect(decidePublicAppDoor("open")).toBe("workspace");
  });

  it("เปิดเมื่อไม่มีคำประกาศหรืออ่านฐานไม่ได้ ตาม ADR 0014 ข้อ 4", () => {
    expect(decidePublicAppDoor("unknown")).toBe("workspace");
  });
});
