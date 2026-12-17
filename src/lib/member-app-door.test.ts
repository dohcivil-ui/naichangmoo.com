import { describe, expect, it } from "vitest";
import { decideMemberAppDoor } from "./member-app-door";

describe("decideMemberAppDoor", () => {
  it("ยังไม่เข้าสู่ระบบ ได้หน้าเชิญเข้าสู่ระบบ ไม่ว่าทะเบียนจะว่าอย่างไร", () => {
    expect(decideMemberAppDoor("open", false)).toBe("sign_in");
    expect(decideMemberAppDoor("preparing", false)).toBe("sign_in");
    expect(decideMemberAppDoor("unknown", false)).toBe("sign_in");
  });

  it("เข้าสู่ระบบแล้ว ทะเบียนบอกว่ายังเตรียมระบบ ประตูปิด", () => {
    expect(decideMemberAppDoor("preparing", true)).toBe("preparing");
  });

  it("เข้าสู่ระบบแล้ว ทะเบียนเปิด หรือไม่มีคำประกาศ (ADR 0014 ข้อ 4) ได้หน้าทำงาน", () => {
    expect(decideMemberAppDoor("open", true)).toBe("workspace");
    expect(decideMemberAppDoor("unknown", true)).toBe("workspace");
  });
});
