import { describe, expect, it } from "vitest";
import { landingNavigationContract } from "@/lib/landing-interactions";
import { platformApps } from "@/lib/platform";
import {
  activePromotion,
  buildPricingView,
  capabilityOrder,
  dayPass,
  dayPassBreakEvenDays,
  formatBaht,
  perDayBaht,
  pricingCapabilityRows,
  pricingTiers,
  promotionStatus,
  promotionWindow,
  restrictedAccessNote,
  seededPriceBook,
  taxBaseBaht,
  validatePriceBook,
  vipPriceNow,
  yearlySaving,
  memberFreeAppsPendingNote,
  type PriceBook,
  type PricePromotion
} from "@/lib/pricing";

/**
 * ADR 0011 approved the first price set; ADR 0027 moved the prices into `platform_prices`, seeded by
 * migration 0019 with exactly that set. These tests hold the seeded figures (`seededPriceBook`, which
 * `platform-pricing.test.ts` ties to the SQL) and, more usefully, hold the rule that every other
 * figure is derived from a price book. The relationships ADR 0011 settled are no longer asserted over
 * constants — the constants are gone — but enforced at write time by `validatePriceBook`.
 */
const book = seededPriceBook;
const NOW = new Date("2026-12-17T05:00:00.000Z");

describe("approved prices", () => {
  it("seeds the figures ADR 0011 approved", () => {
    expect(book.vip_monthly).toBe(1170);
    expect(book.vip_yearly).toBe(10440);
    expect(book.day_pass).toBe(49);
  });

  it("derives the yearly saving from the two prices instead of repeating a number", () => {
    const saving = yearlySaving(book);
    expect(saving.baht).toBe(book.vip_monthly * 12 - book.vip_yearly);
    expect(saving.baht).toBe(3600);
    expect(saving.percent).toBeCloseTo(25.6, 1);
  });

  it("ties the 29-baht-a-day claim to the yearly cycle and nothing else", () => {
    // 10,440 / 365 = 28.60, which rounds to the 29 in the ad copy. The monthly cycle is 39.00, so
    // showing 29 beside it would quote a price the buyer will not be charged. ADR 0011 forbids it.
    expect(perDayBaht(book.vip_yearly, "yearly")).toBeCloseTo(28.6, 2);
    expect(Math.round(perDayBaht(book.vip_yearly, "yearly"))).toBe(29);
    expect(perDayBaht(book.vip_monthly, "monthly")).toBeCloseTo(39, 2);
    expect(Math.round(perDayBaht(book.vip_monthly, "monthly"))).not.toBe(29);
  });

  it("computes the VAT base from the inclusive price", () => {
    expect(taxBaseBaht(book.vip_monthly)).toBeCloseTo(1093.46, 2);
    expect(taxBaseBaht(book.vip_yearly)).toBeCloseTo(9757.01, 2);
  });

  it("keeps every figure out of the tier copy so there is one place to change a price", () => {
    const copy = pricingTiers.flatMap((tier) => [tier.name, tier.summary, ...tier.highlights]);
    for (const text of copy) expect(text).not.toMatch(/\d[\d,]*\s*บาท/);
  });
});

describe("the day pass is a separate product", () => {
  it("is not a membership tier and carries no price of its own in source", () => {
    // Priced as a subscription it would be 1,470 a month against VIP's 1,170 for every app, so
    // nobody would ever choose it. ADR 0011 makes it a pass sold by the day instead. ADR 0027 moved
    // its price to the `day_pass` row, so the copy object must not hold one.
    expect(pricingTiers.map((tier) => tier.id)).not.toContain("day_pass");
    expect(Object.keys(dayPass)).not.toContain("priceBaht");
  });

  it("never appears as a column in the tier comparison", () => {
    for (const row of pricingCapabilityRows()) {
      expect(Object.keys(row.allowed)).not.toContain("day_pass");
    }
  });

  it("costs more per day than either subscription, which is the point of it", () => {
    // The premium is the mechanism: it prices flexibility and pushes a regular user to subscribe.
    expect(book.day_pass).toBeGreaterThan(perDayBaht(book.vip_monthly, "monthly"));
    expect(perDayBaht(book.vip_monthly, "monthly")).toBeGreaterThan(perDayBaht(book.vip_yearly, "yearly"));
  });

  it("breaks even against VIP monthly at 24 days, above a working month", () => {
    // Recorded so the trade-off stays visible: a weekday-only buyer at 22 days still pays less on
    // passes (1,078) than on VIP (1,170). Raising the pass to 55 would move break-even to 22 and
    // close that gap. The owner chose 49 knowingly; this test makes the consequence surface if
    // either seeded price moves.
    expect(dayPassBreakEvenDays(book, "monthly")).toBe(24);
    expect(22 * book.day_pass).toBeLessThan(book.vip_monthly);
    expect(24 * book.day_pass).toBeGreaterThan(book.vip_monthly);
  });
});

describe("the relationships ADR 0011 settled are enforced when a price is written", () => {
  it("accepts the seeded book", () => {
    expect(validatePriceBook(seededPriceBook)).toEqual({ ok: true });
  });

  it("refuses a day pass that is not the dearest per day", () => {
    expect(validatePriceBook({ ...book, day_pass: 39 })).toEqual({ ok: false, reason: "day_pass_not_dearest_per_day" });
  });

  it("refuses a yearly price that is not cheaper per day than monthly", () => {
    expect(validatePriceBook({ ...book, vip_yearly: 14300 })).toEqual({ ok: false, reason: "yearly_not_cheaper_per_day" });
  });

  it("refuses a yearly price at or above twelve months, which would turn the saving badge negative", () => {
    const next: PriceBook = { vip_monthly: 1000, vip_yearly: 12100, day_pass: 49 };
    expect(validatePriceBook(next)).toEqual({ ok: false, reason: "yearly_not_below_twelve_months" });
  });

  it.each([0, 1.5, 1_000_001])("refuses %s as an amount", (amount) => {
    expect(validatePriceBook({ ...book, vip_monthly: amount })).toEqual({ ok: false, reason: "invalid_amount" });
  });
});

describe("the public page shows what it showed before the prices moved to the database", () => {
  it("builds the same figures from the seeded book with no promotion", () => {
    expect(buildPricingView(seededPriceBook, [], NOW)).toEqual({
      vip: {
        monthly: { standard: 1170, promotion: null, payable: 1170, perDay: 39 },
        yearly: { standard: 10440, promotion: null, payable: 10440, perDay: 10440 / 365 }
      },
      saving: { baht: 3600, percent: (3600 / 14040) * 100 },
      dayPassBaht: 49
    });
  });

  it("formats to the six strings the page has always printed", () => {
    const view = buildPricingView(seededPriceBook, [], NOW);
    expect(formatBaht(view.vip.monthly.payable)).toBe("1,170.00");
    expect(formatBaht(view.vip.monthly.perDay, 2)).toBe("39.00");
    expect(formatBaht(view.vip.yearly.payable)).toBe("10,440.00");
    expect(formatBaht(view.vip.yearly.perDay, 2)).toBe("28.60");
    expect(formatBaht(view.saving.baht)).toBe("3,600.00");
    expect(formatBaht(view.dayPassBaht)).toBe("49.00");
  });
});

describe("promotions expire on their own", () => {
  const promotion: PricePromotion = {
    id: "test-songkran",
    label: "ราคาช่วงสงกรานต์",
    target: "vip_yearly",
    promoPriceBaht: 8900,
    startsAtIso: "2026-04-01T00:00:00.000Z",
    endsAtIso: "2026-04-30T00:00:00.000Z"
  };

  it("applies inside the window and stops outside it, without anyone editing the standing price", () => {
    // Calls the real function. The previous version tested a `find` written again inside this file,
    // so the shipped code could break and the test would stay green.
    expect(activePromotion([promotion], "vip_yearly", new Date("2026-04-15T00:00:00.000Z"))).toBe(promotion);
    expect(activePromotion([promotion], "vip_yearly", new Date("2026-03-31T23:59:59.000Z"))).toBeNull();
    expect(activePromotion([promotion], "vip_yearly", new Date("2026-04-30T00:00:00.000Z"))).toBeNull();
    expect(activePromotion([promotion], "vip_monthly", new Date("2026-04-15T00:00:00.000Z"))).toBeNull();
  });

  it("shows the standing price when there is no promotion", () => {
    const yearly = vipPriceNow(book, [], "yearly", NOW);
    expect(yearly.payable).toBe(book.vip_yearly);
    expect(yearly.promotion).toBeNull();
  });

  it("ignores a promotion that is not below the standing price", () => {
    const notCheaper = { ...promotion, promoPriceBaht: 10440 };
    const yearly = vipPriceNow(book, [notCheaper], "yearly", new Date("2026-04-15T00:00:00.000Z"));
    expect(yearly).toEqual({ standard: 10440, promotion: null, payable: 10440 });
  });
});

describe("a promotion window is whole Thai days", () => {
  // 2026-12-17 12:00 เวลาไทย
  const now = new Date("2026-12-17T05:00:00.000Z");

  it("makes a one-day window exactly 24 hours, starting at midnight in Bangkok", () => {
    const window = promotionWindow("2026-12-20", "2026-12-20", now);
    expect(window).toEqual({
      ok: true,
      startsAt: new Date("2026-12-19T17:00:00.000Z"),
      endsAt: new Date("2026-12-20T17:00:00.000Z")
    });
  });

  it("counts the last day in full, ending at the next midnight in Bangkok", () => {
    const window = promotionWindow("2026-12-17", "2026-12-31", now);
    expect(window.ok && window.endsAt.toISOString()).toBe("2026-12-31T17:00:00.000Z");
  });

  it("refuses an end before the start", () => {
    expect(promotionWindow("2026-12-20", "2026-12-19", now)).toEqual({ ok: false, reason: "invalid_window" });
  });

  it("refuses a start yesterday but allows today", () => {
    expect(promotionWindow("2026-12-16", "2026-12-20", now)).toEqual({ ok: false, reason: "starts_in_past" });
    expect(promotionWindow("2026-12-17", "2026-12-20", now).ok).toBe(true);
  });

  it("uses the Bangkok date for today, not the UTC date", () => {
    // 2026-12-17 23:30 UTC is already 2026-12-18 in Bangkok
    const lateNight = new Date("2026-12-17T23:30:00.000Z");
    expect(promotionWindow("2026-12-17", "2026-12-20", lateNight)).toEqual({ ok: false, reason: "starts_in_past" });
  });

  it("allows 366 days and refuses 367", () => {
    expect(promotionWindow("2027-01-01", "2028-01-01", now).ok).toBe(true);
    expect(promotionWindow("2027-01-01", "2028-01-02", now)).toEqual({ ok: false, reason: "window_too_long" });
  });

  it.each([
    ["garbage", "2026-12-20"],
    ["2026-12-20", ""],
    ["2027-02-30", "2027-03-01"],
    ["20/12/2569", "2026-12-21"]
  ])("refuses %s to %s as not a date", (startsOn, endsOn) => {
    expect(promotionWindow(startsOn, endsOn, now)).toEqual({ ok: false, reason: "invalid_window" });
  });
});

describe("a promotion's status is read from the clock", () => {
  const window = { startsAtIso: "2026-12-19T17:00:00.000Z", endsAtIso: "2026-12-20T17:00:00.000Z", cancelledAtIso: null };

  it("is upcoming before the start, active inside, ended at the end instant", () => {
    expect(promotionStatus(window, new Date("2026-12-19T16:59:59.999Z"))).toBe("upcoming");
    expect(promotionStatus(window, new Date("2026-12-19T17:00:00.000Z"))).toBe("active");
    expect(promotionStatus(window, new Date("2026-12-20T16:59:59.999Z"))).toBe("active");
    expect(promotionStatus(window, new Date("2026-12-20T17:00:00.000Z"))).toBe("ended");
  });

  it("is cancelled whatever the clock says once it has been cancelled", () => {
    const cancelled = { ...window, cancelledAtIso: "2026-12-18T00:00:00.000Z" };
    expect(promotionStatus(cancelled, new Date("2026-12-20T00:00:00.000Z"))).toBe("cancelled");
  });
});

describe("the public page during a promotion", () => {
  const yearlyPromotion: PricePromotion = {
    id: "promo-test",
    label: "ทดสอบ",
    target: "vip_yearly",
    promoPriceBaht: 8900,
    startsAtIso: "2026-12-16T17:00:00.000Z",
    endsAtIso: "2026-12-18T17:00:00.000Z"
  };

  it("quotes the promotional price and its own per-day figure, keeps the saving on standing prices", () => {
    const view = buildPricingView(seededPriceBook, [yearlyPromotion], NOW);
    expect(view.vip.yearly).toEqual({ standard: 10440, promotion: yearlyPromotion, payable: 8900, perDay: 8900 / 365 });
    expect(formatBaht(view.vip.yearly.perDay, 2)).toBe("24.38");
    expect(view.saving.baht).toBe(3600);
    expect(view.vip.monthly).toEqual({ standard: 1170, promotion: null, payable: 1170, perDay: 39 });
  });

  it("goes back to the standing price once the window has passed", () => {
    const view = buildPricingView(seededPriceBook, [yearlyPromotion], new Date("2026-12-18T17:00:00.000Z"));
    expect(view.vip.yearly.payable).toBe(10440);
    expect(view.vip.yearly.promotion).toBeNull();
  });
});

describe("access page content", () => {
  it("routes the organization tier to the quotation intake rather than to a checkout", () => {
    const organization = pricingTiers.find((tier) => tier.id === "organization");
    expect(organization?.cta.href).toBe("/enterprise");
    // ADR 0011 permits stating a price and does not open payment collection.
    expect(pricingTiers.every((tier) => !/pay|checkout|ชำระเงิน/i.test(tier.cta.label))).toBe(true);
  });

  it("names no project cap, because this page runs before entry", () => {
    // ADR 0010: no surface before entry names the cap. The access page is one of those surfaces.
    const surfaces = pricingTiers.flatMap((tier) => [tier.summary, ...tier.highlights]);
    for (const text of surfaces) expect(text).not.toContain("1 โครงการ");
  });

  it("carries the restricted app as a footnote and never as a tier", () => {
    expect(pricingTiers.map((tier) => tier.id)).not.toContain("doh_staff_only");
    expect(restrictedAccessNote(["LAND ACQUISITION V2"])).toContain("กรมทางหลวง");
  });

  it("has no footnote at all when nothing restricted has been announced", () => {
    // ADR 0014. A footnote exists to explain one app; with no app to explain, a paragraph about a
    // restriction that never names what is restricted leaves the reader worse off than silence.
    expect(restrictedAccessNote([])).toBeNull();
  });

  it("names every announced app in the footnote rather than only the first", () => {
    const note = restrictedAccessNote(["LAND ACQUISITION V2", "SURVEY V2"]);
    expect(note).toContain("LAND ACQUISITION V2");
    expect(note).toContain("SURVEY V2");
  });

  it("reaches the page from the main menu", () => {
    expect(landingNavigationContract.find((item) => item.id === "pricing")?.href).toBe("/pricing");
  });
});

describe("capability table", () => {
  it("derives every cell from the policy the server enforces, not from authored ticks", () => {
    const rows = pricingCapabilityRows();
    expect(rows.map((row) => row.capability)).toEqual([...capabilityOrder]);

    const allowed = (capability: string) => rows.find((row) => row.capability === capability)!.allowed;

    // The one difference the table exists to show: a trial may work but may not take work out.
    expect(allowed("export").trial).toBe(false);
    expect(allowed("print").trial).toBe(false);
    expect(allowed("export").vip).toBe(true);
    expect(allowed("export").member_free).toBe(true);
    expect(allowed("export").organization).toBe(true);

    expect(allowed("read").trial).toBe(true);
    expect(allowed("edit").trial).toBe(true);
    expect(allowed("run_ai").trial).toBe(true);
    expect(allowed("create_project").trial).toBe(true);
  });

  it("covers every tier in every row", () => {
    for (const row of pricingCapabilityRows()) {
      expect(Object.keys(row.allowed).sort()).toEqual(pricingTiers.map((tier) => tier.id).sort());
    }
  });
});

describe("no app is named in source", () => {
  /**
   * IP-090 / ADR 0014. Which apps are free, and which are restricted, is a statement an
   * administrator makes in the registry. Before this, two app names sat in a highlights array and
   * a third sat in the footnote, so the page kept advertising an app after it was withdrawn until
   * somebody committed a fix.
   *
   * Scanned against the real catalogue rather than against a list of strings typed here, so an app
   * added to the platform tomorrow is covered without anyone remembering to extend this test.
   */
  const appNames = platformApps.map((app) => app.name);

  it("lets a tier name only the app it is a tier of, and no other", () => {
    // The trial tier says ESTIMETR because it is that app's trial and its call to action goes to
    // that app's own page. That is a description of the tier, not a claim about which apps come
    // with it. The exception is therefore tied to a checkable fact — the tier links there — rather
    // than to a name somebody remembered to allow, which is how a carve-out survives its reason.
    for (const tier of pricingTiers) {
      const ownApp = platformApps.find((app) => tier.cta.href === `/market/${app.slug}`);
      const forbidden = appNames.filter((name) => name !== ownApp?.name);
      for (const text of [tier.name, tier.summary, ...tier.highlights]) {
        for (const name of forbidden) expect(text).not.toContain(name);
      }
    }
  });

  it("names no app at all in the tier that describes a set of apps", () => {
    // member_free is the claim IP-090 exists to move: which apps are free is the registry's to say.
    const tier = pricingTiers.find((item) => item.id === "member_free")!;
    expect(tier.cta.href).not.toMatch(/^\/market\//);
    for (const text of [tier.name, tier.summary, ...tier.highlights]) {
      for (const name of appNames) expect(text).not.toContain(name);
    }
  });

  it("keeps every app name out of the sentence shown when nothing is announced", () => {
    // The fallback is the one place a stale list would be most tempting to keep.
    for (const name of appNames) expect(memberFreeAppsPendingNote).not.toContain(name);
  });

  it("builds the restricted footnote from names it is given, never from names it holds", () => {
    // Passing nothing must produce nothing. If this file still knew an app name, it would leak here.
    expect(restrictedAccessNote([])).toBeNull();
    const note = restrictedAccessNote(["ตัวอย่างแอป"]) ?? "";
    for (const name of appNames) expect(note).not.toContain(name);
  });
});
