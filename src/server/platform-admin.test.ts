import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ADR 0012 turns on one property: the check refuses unless it can prove a grant. The case worth
 * testing hardest is the third one — a database that cannot be read. Systems fail open there,
 * because "we could not check, so carry on" looks like resilience and is actually an open door.
 */

const getPlatformSessionUser = vi.fn();
const getDb = vi.fn();

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/server/auth-session", () => ({ getPlatformSessionUser: (...args: unknown[]) => getPlatformSessionUser(...args) }));
vi.mock("@/db", () => ({ getDb: () => getDb() }));

/** Mimics the drizzle chain used by the lookup: select().from().where().limit(). */
function dbReturning(rows: unknown[]) {
  const chain = {
    select: () => chain,
    from: () => chain,
    where: () => chain,
    limit: () => Promise.resolve(rows),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(rows).then(resolve)
  };
  return chain;
}

function dbThatThrows() {
  return {
    select: () => {
      throw new Error("connection refused");
    }
  };
}

const session = { id: "user-1", email: "admin@example.com", name: "ผู้ดูแล" };

describe("resolvePlatformAdmin fails closed", () => {
  beforeEach(() => {
    vi.resetModules();
    getPlatformSessionUser.mockReset();
    getDb.mockReset();
  });

  it("refuses when there is no session", async () => {
    getPlatformSessionUser.mockResolvedValue(null);
    getDb.mockReturnValue(dbReturning([{ id: "admin-row", grantedAt: new Date() }]));

    const { resolvePlatformAdmin } = await import("@/server/platform-admin");
    const result = await resolvePlatformAdmin();

    expect(result).toEqual({ ok: false, reason: "unauthenticated" });
  });

  it("refuses a signed-in member who holds no grant", async () => {
    getPlatformSessionUser.mockResolvedValue(session);
    getDb.mockReturnValue(dbReturning([]));

    const { resolvePlatformAdmin } = await import("@/server/platform-admin");
    const result = await resolvePlatformAdmin();

    expect(result).toEqual({ ok: false, reason: "not_an_administrator" });
  });

  it("refuses when the grant cannot be read at all", async () => {
    // The failure mode this exists for: an unreadable table is not evidence of permission.
    getPlatformSessionUser.mockResolvedValue(session);
    getDb.mockReturnValue(dbThatThrows());

    const { resolvePlatformAdmin } = await import("@/server/platform-admin");
    const result = await resolvePlatformAdmin();

    expect(result).toEqual({ ok: false, reason: "unavailable" });
  });

  it("allows only when an unrevoked grant is found", async () => {
    const grantedAt = new Date("2026-08-24T00:00:00.000Z");
    getPlatformSessionUser.mockResolvedValue(session);
    getDb.mockReturnValue(dbReturning([{ id: "admin-row", grantedAt }]));

    const { resolvePlatformAdmin } = await import("@/server/platform-admin");
    const result = await resolvePlatformAdmin();

    expect(result).toEqual({
      ok: true,
      admin: { userId: "user-1", email: "admin@example.com", name: "ผู้ดูแล", grantedAt }
    });
  });
});

/**
 * ADR 0026. ลำดับการตัดสินการถอนเป็นฟังก์ชันล้วน ข้อที่ต้องถือให้แน่นคือสองคนถอนกันเองพร้อมกัน:
 * คนที่ได้ล็อกทีหลังเห็นรายชื่อที่ตัวเองถูกถอนไปแล้ว จึงต้องถูกปฏิเสธเพราะไม่ได้เป็นผู้ดูแลแล้ว
 */
describe("decideRevocation", () => {
  it("allows one administrator to revoke another", async () => {
    const { decideRevocation } = await import("@/server/platform-admin");
    expect(decideRevocation({ activeUserIds: ["a", "b"], actorId: "a", targetUserId: "b" })).toEqual({ ok: true });
  });

  it("refuses an actor who is no longer an administrator, before anything else", async () => {
    const { decideRevocation } = await import("@/server/platform-admin");
    expect(decideRevocation({ activeUserIds: ["a"], actorId: "b", targetUserId: "a" })).toEqual({
      ok: false,
      reason: "actor_not_an_administrator"
    });
  });

  it("refuses a target who holds no grant", async () => {
    const { decideRevocation } = await import("@/server/platform-admin");
    expect(decideRevocation({ activeUserIds: ["a", "b"], actorId: "a", targetUserId: "c" })).toEqual({
      ok: false,
      reason: "not_an_administrator"
    });
  });

  it("refuses to remove the last administrator, even when they revoke themselves", async () => {
    const { decideRevocation } = await import("@/server/platform-admin");
    expect(decideRevocation({ activeUserIds: ["a"], actorId: "a", targetUserId: "a" })).toEqual({
      ok: false,
      reason: "last_administrator"
    });
  });

  it("refuses self-revocation while others remain", async () => {
    const { decideRevocation } = await import("@/server/platform-admin");
    expect(decideRevocation({ activeUserIds: ["a", "b"], actorId: "a", targetUserId: "a" })).toEqual({
      ok: false,
      reason: "cannot_revoke_self"
    });
  });

  it("counts two rows of one person as one administrator", async () => {
    const { decideRevocation } = await import("@/server/platform-admin");
    expect(decideRevocation({ activeUserIds: ["a", "a"], actorId: "a", targetUserId: "a" })).toEqual({
      ok: false,
      reason: "last_administrator"
    });
    expect(decideRevocation({ activeUserIds: ["a", "b", "b"], actorId: "a", targetUserId: "b" })).toEqual({ ok: true });
  });
});

describe("normalizeGrantEmail", () => {
  it("trims and lowercases, matching the break-glass script's lower(email)", async () => {
    const { normalizeGrantEmail } = await import("@/server/platform-admin");
    expect(normalizeGrantEmail("  Somchai.K@Example.COM ")).toBe("somchai.k@example.com");
  });

  it.each(["", "   ", "no-at-sign", `${"a".repeat(250)}@x.co`])("refuses %j", async (raw) => {
    const { normalizeGrantEmail } = await import("@/server/platform-admin");
    expect(normalizeGrantEmail(raw)).toBeNull();
  });

  it("accepts an address of exactly 254 characters", async () => {
    const { normalizeGrantEmail } = await import("@/server/platform-admin");
    const email = `${"a".repeat(246)}@x.co.th`;
    expect(email).toHaveLength(254);
    expect(normalizeGrantEmail(email)).toBe(email);
  });
});

describe("granting and revoking check their input before touching the database", () => {
  it("refuses a malformed email and a missing reason without opening a connection", async () => {
    getDb.mockReset();
    getDb.mockImplementation(() => {
      throw new Error("must not be called");
    });
    const { grantPlatformAdministrator, revokePlatformAdministrator } = await import("@/server/platform-admin");
    await expect(grantPlatformAdministrator({ email: "nobody", grantedBy: "a", note: "ผู้ช่วย" })).resolves.toEqual({
      ok: false,
      reason: "invalid_email"
    });
    await expect(grantPlatformAdministrator({ email: "x@y.z", grantedBy: "a", note: " ab " })).resolves.toEqual({
      ok: false,
      reason: "reason_required"
    });
    await expect(revokePlatformAdministrator({ userId: "b", revokedBy: "a", note: "" })).resolves.toEqual({
      ok: false,
      reason: "reason_required"
    });
    expect(getDb).not.toHaveBeenCalled();
  });
});
