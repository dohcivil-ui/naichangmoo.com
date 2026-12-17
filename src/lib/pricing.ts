import { listCapabilities, type Capability, type Entitlement, type EntitlementState } from "@/lib/entitlement";
import { ESTIMETR_TRIAL_DAYS, ESTIMETR_TRIAL_LIMITS } from "@/lib/estimeter-trial";
import { landingActionContract } from "@/lib/landing-interactions";
import { shiftDays, splitIso, todayIsoBangkok } from "@/lib/thai-date";

/**
 * The formulas and the copy for every figure the platform states about money. ADR 0011 approved the
 * first set and required a single home for it, because the same number appears on a card, in a
 * per-day line, on a discount badge and in ad copy — four copies means one of them is stale the
 * day a price moves.
 *
 * ADR 0027 moved that home: the prices themselves are rows an administrator sets (`platform_prices`,
 * read through `src/server/platform-pricing.ts`), and this file keeps only what is not a price —
 * the formulas, the rules the prices must keep to, and the words. It stays free of the database on
 * purpose: a client component imports it, and `architecture-fence` forbids `lib` from reaching a
 * table. Every figure on the page is computed here from a `PriceBook` handed in by the server.
 *
 * ADR 0011 also holds that this page may state prices at all, superseding the rule in
 * docs/requirements/civil-apps-market.md that forbade a numeric package price.
 */

export const VAT_PERCENT = 7;

/** Stated as VAT-inclusive, which is what a Thai buyer expects to compare. */
export const vatInclusiveNote = "ทุกรายการเป็นราคารวมภาษีมูลค่าเพิ่มแล้ว";

export type BillingPeriod = "monthly" | "yearly";

export type PriceKey = "vip_monthly" | "vip_yearly" | "day_pass";

export const PRICE_KEYS: readonly PriceKey[] = ["vip_monthly", "vip_yearly", "day_pass"];

export const priceKeyLabel: Record<PriceKey, string> = {
  vip_monthly: "สมาชิก VIP รายเดือน",
  vip_yearly: "สมาชิก VIP รายปี",
  day_pass: "บัตรรายวัน แยกแอป"
};

export const priceKeyUnit: Record<PriceKey, string> = {
  vip_monthly: "/เดือน",
  vip_yearly: "/ปี",
  day_pass: "/วัน"
};

/** One standing price per item, whole baht, VAT-inclusive. */
export type PriceBook = Record<PriceKey, number>;

/**
 * ค่าที่ migration 0019 ใส่ไว้ · **ไม่ใช่ราคาที่หน้าเว็บแสดง** (ตั้งชื่อแบบ seededAccess ของ ADR 0014)
 * ใช้ในเทสต์และเป็นหลักฐานของ seed เท่านั้น — `platform-pricing.test.ts` เฝ้าให้ตรงกับ SQL ของ 0019
 * ถ้าฐานอ่านไม่ได้ หน้าเว็บไม่ถอยมาใช้ค่านี้ (ADR 0027 ข้อ 3)
 */
export const seededPriceBook: PriceBook = { vip_monthly: 1170, vip_yearly: 10440, day_pass: 49 };

export const PRICE_MIN_BAHT = 1;
export const PRICE_MAX_BAHT = 1_000_000;

const BILLING_KEY: Record<BillingPeriod, PriceKey> = { monthly: "vip_monthly", yearly: "vip_yearly" };

/**
 * A month is billed as 30 days and a year as 365, so the per-day figure matches the billing cycle
 * a buyer is actually on. The yearly cycle works out at 28.60, which is the 29 baht in the ad
 * copy; the monthly cycle is 39.00. ADR 0011 forbids showing the yearly figure beside the monthly
 * price for that reason.
 */
const DAYS_IN_PERIOD: Record<BillingPeriod, number> = { monthly: 30, yearly: 365 };

export function perDayBaht(amountBaht: number, period: BillingPeriod): number {
  return amountBaht / DAYS_IN_PERIOD[period];
}

export type PriceBookRefusal =
  | "invalid_amount"
  | "day_pass_not_dearest_per_day"
  | "yearly_not_cheaper_per_day"
  | "yearly_not_below_twelve_months";

/**
 * The relationships ADR 0011 settled, enforced when a price is written. They used to be held by
 * tests over constants; with the figures in a table, a test over source would guard nothing, so the
 * same rules refuse the write instead. Changing a relationship is an ADR change, not a typed number.
 *
 * A day pass is deliberately the dearest per day, above both VIP cycles. That is the product
 * working, not a mistake to be tidied away: the pass buys flexibility for someone with one urgent
 * job, and charging a premium for it is what keeps a regular user moving to a subscription.
 */
export function validatePriceBook(book: PriceBook): { ok: true } | { ok: false; reason: PriceBookRefusal } {
  for (const key of PRICE_KEYS) {
    const amount = book[key];
    if (!Number.isInteger(amount) || amount < PRICE_MIN_BAHT || amount > PRICE_MAX_BAHT) {
      return { ok: false, reason: "invalid_amount" };
    }
  }
  const monthlyPerDay = perDayBaht(book.vip_monthly, "monthly");
  const yearlyPerDay = perDayBaht(book.vip_yearly, "yearly");
  if (!(book.day_pass > monthlyPerDay)) return { ok: false, reason: "day_pass_not_dearest_per_day" };
  if (!(monthlyPerDay > yearlyPerDay)) return { ok: false, reason: "yearly_not_cheaper_per_day" };
  if (!(book.vip_yearly < book.vip_monthly * 12)) return { ok: false, reason: "yearly_not_below_twelve_months" };
  return { ok: true };
}

/** Twelve monthly payments against one yearly payment. Derived, never typed in. */
export function yearlySaving(book: PriceBook): { baht: number; percent: number } {
  const twelveMonths = book.vip_monthly * 12;
  const baht = twelveMonths - book.vip_yearly;
  return { baht, percent: (baht / twelveMonths) * 100 };
}

/**
 * Days of passes before subscribing is cheaper. Derived, so a price change moves it visibly.
 *
 * Against VIP monthly at the seeded prices it breaks even at 24 days, which is above a Thai working
 * month of about 22 — so a weekday-only user is still ~92 baht better off on passes. The owner
 * accepted that, on the view that few buyers run 22 days and that a two or three day pass should
 * not feel punitive.
 */
export function dayPassBreakEvenDays(book: PriceBook, period: BillingPeriod = "monthly"): number {
  return Math.ceil(book[BILLING_KEY[period]] / book.day_pass);
}

export function taxBaseBaht(amount: number): number {
  return amount / (1 + VAT_PERCENT / 100);
}

/**
 * ทศนิยมสองตำแหน่งเป็นค่าตั้งต้น ตามกฎของโปรเจกต์ที่ว่าตัวเลขเงินแสดงสองตำแหน่งเสมอ
 * ราคาที่หน้าขายกับยอดในใบงานจึงอ่านเป็นแบบเดียวกัน ไม่ใช่ 1,170 ที่หนึ่งและ 1,170.00 ที่หนึ่ง
 */
export function formatBaht(amount: number, fractionDigits = 2): string {
  return amount.toLocaleString("th-TH", {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits
  });
}

/**
 * Said in place of every figure when the prices cannot be read. ADR 0027: the page does not fall
 * back to the seeded figures, because a price the administrator has since changed would reappear
 * every time the database hiccuped — a wrong statement, which is worse than none.
 */
export const priceUnavailableNote = "ขณะนี้ยังแสดงราคาไม่ได้ กรุณาลองใหม่อีกครั้งในอีกสักครู่";

/* -------------------------------------------------------------------------------------------- */
/* Promotions                                                                                    */
/* -------------------------------------------------------------------------------------------- */

export type PromotionTarget = PriceKey;

/**
 * A promotion carries its own end date rather than overwriting the standing price. ADR 0011: a
 * promotion that is applied by editing the real price needs someone to remember to change it
 * back, and the day they forget is the day it becomes permanent. This one expires on its own.
 * ADR 0027 makes promotions rows an administrator sets; the server hands them in here.
 */
export type PricePromotion = {
  id: string;
  label: string;
  target: PromotionTarget;
  promoPriceBaht: number;
  startsAtIso: string;
  endsAtIso: string;
};

export function activePromotion(
  promotions: readonly PricePromotion[],
  target: PromotionTarget,
  now: Date
): PricePromotion | null {
  const at = now.getTime();
  return (
    promotions.find((promotion) => {
      const starts = new Date(promotion.startsAtIso).getTime();
      const ends = new Date(promotion.endsAtIso).getTime();
      return promotion.target === target && Number.isFinite(starts) && Number.isFinite(ends) && starts <= at && at < ends;
    }) ?? null
  );
}

/**
 * Which items a promotion may be set on today. The database accepts `day_pass` already; the page
 * has no struck-through design for the pass yet, so the server refuses it until that is designed
 * (no migration needed to open it).
 */
export const PROMOTABLE_TARGETS: readonly PromotionTarget[] = ["vip_monthly", "vip_yearly"];
export const PROMOTION_LABEL_MAX = 60;
export const PROMOTION_MAX_DAYS = 366;

export type PromotionStatus = "upcoming" | "active" | "ended" | "cancelled";

/** `[startsAt, endsAt)` — the instant the window ends it is over, exactly as `activePromotion` reads it. */
export function promotionStatus(
  promotion: { startsAtIso: string; endsAtIso: string; cancelledAtIso: string | null },
  now: Date
): PromotionStatus {
  if (promotion.cancelledAtIso !== null) return "cancelled";
  const at = now.getTime();
  if (at < new Date(promotion.startsAtIso).getTime()) return "upcoming";
  if (at >= new Date(promotion.endsAtIso).getTime()) return "ended";
  return "active";
}

export type PromotionWindowRefusal = "invalid_window" | "starts_in_past" | "window_too_long";

const DAY_MS = 86_400_000;

/**
 * วันที่แบบ YYYY-MM-DD ตามเวลากรุงเทพ · วันสิ้นสุดนับรวมวันนั้นทั้งวัน
 *
 * คนพูดว่า "ลดถึงวันที่ 30" หมายถึงทั้งวันที่ 30 ช่วงที่เก็บจึงจบตอนเที่ยงคืนต้นวันถัดไปตามเวลาไทย ·
 * เริ่มย้อนหลังไม่ได้ · ยาวสุด 366 วันกันพิมพ์ปีผิด
 */
export function promotionWindow(
  startsOn: string,
  endsOn: string,
  now: Date
): { ok: true; startsAt: Date; endsAt: Date } | { ok: false; reason: PromotionWindowRefusal } {
  if (!splitIso(startsOn) || !splitIso(endsOn) || endsOn < startsOn) return { ok: false, reason: "invalid_window" };
  if (startsOn < todayIsoBangkok(now)) return { ok: false, reason: "starts_in_past" };
  const days = (Date.parse(`${endsOn}T00:00:00Z`) - Date.parse(`${startsOn}T00:00:00Z`)) / DAY_MS + 1;
  if (days > PROMOTION_MAX_DAYS) return { ok: false, reason: "window_too_long" };
  return {
    ok: true,
    startsAt: new Date(`${startsOn}T00:00:00+07:00`),
    endsAt: new Date(`${shiftDays(endsOn, 1)}T00:00:00+07:00`)
  };
}

/** A promotion applies only when it is actually below the standing price. */
export function vipPriceNow(
  book: PriceBook,
  promotions: readonly PricePromotion[],
  period: BillingPeriod,
  now: Date
): { standard: number; promotion: PricePromotion | null; payable: number } {
  const standard = book[BILLING_KEY[period]];
  const found = activePromotion(promotions, BILLING_KEY[period], now);
  const promotion = found && found.promoPriceBaht < standard ? found : null;
  return { standard, promotion, payable: promotion ? promotion.promoPriceBaht : standard };
}

export type PricingView = {
  vip: Record<BillingPeriod, { standard: number; promotion: PricePromotion | null; payable: number; perDay: number }>;
  saving: { baht: number; percent: number };
  dayPassBaht: number;
};

/**
 * Everything the public page shows, resolved once on the server so a promotion window cannot open
 * between the server render and hydration and leave two different prices on the same screen.
 *
 * The per-day line follows what the buyer pays at that moment (ADR 0027 ข้อ 8): during a promotion
 * it is the promotional price over the period, never the standing price beside a promotional one.
 * The yearly saving badge stays on the standing prices.
 */
export function buildPricingView(book: PriceBook, promotions: readonly PricePromotion[], now: Date): PricingView {
  const resolve = (period: BillingPeriod) => {
    const price = vipPriceNow(book, promotions, period, now);
    return { ...price, perDay: perDayBaht(price.payable, period) };
  };
  return {
    vip: { monthly: resolve("monthly"), yearly: resolve("yearly") },
    saving: yearlySaving(book),
    dayPassBaht: book.day_pass
  };
}

/* -------------------------------------------------------------------------------------------- */
/* Tiers                                                                                         */
/* -------------------------------------------------------------------------------------------- */

export type PricingTierId = "trial" | "member_free" | "vip" | "organization";

/** What sits where a price would. A tier either has one, is free, or is answered with a quote. */
export type TierPrice =
  | { kind: "free_for_days"; days: number }
  | { kind: "free" }
  | { kind: "period" }
  | { kind: "quote" };

export type PricingTier = {
  id: PricingTierId;
  eyebrow: string;
  name: string;
  summary: string;
  price: TierPrice;
  highlights: string[];
  cta: { label: string; href: string };
  /** Which enforced state this tier maps to, so the capability table can be derived. */
  state: Extract<EntitlementState, "trial" | "member_free" | "active">;
  featured: boolean;
};

export const pricingTiers: readonly PricingTier[] = [
  {
    id: "trial",
    eyebrow: "สำหรับลองก่อนตัดสินใจ",
    name: "ทดลองใช้ฟรี",
    summary: "ลองถอดปริมาณและประมาณราคาจากแบบจริงของคุณ ก่อนตัดสินใจสมัคร",
    price: { kind: "free_for_days", days: ESTIMETR_TRIAL_DAYS },
    highlights: [
      "นับ 7 วันจากวันที่กดเริ่มใช้งาน",
      "ถอดปริมาณพร้อมบันทึกที่มาของการวัดจากแบบ",
      "ครบกำหนดแล้ว ข้อมูลเดิมยังเปิดดูได้"
    ],
    cta: { label: "เริ่มทดลองใช้ฟรี", href: "/market/estimeter" },
    state: "trial",
    featured: false
  },
  {
    id: "member_free",
    eyebrow: "สำหรับสมาชิกทั่วไป",
    name: "สมาชิกใช้ฟรี",
    summary: "แอปคำนวณและตรวจทานงานออกแบบที่สมาชิกใช้ได้โดยไม่มีค่าใช้จ่าย",
    price: { kind: "free" },
    // No app is named here. ADR 0014: which apps are free is a statement an administrator makes in
    // the registry, and this file may not make it on their behalf — a name typed here would still
    // be on the page the day the app is withdrawn. The list is rendered from the registry instead.
    highlights: ["ส่งออกไฟล์และพิมพ์เอกสารได้"],
    cta: { label: "ดูแอปทั้งหมด", href: landingActionContract.allAppsHref },
    state: "member_free",
    featured: false
  },
  {
    id: "vip",
    eyebrow: "สำหรับคนที่ใช้ทำงานจริงทุกวัน",
    name: "สมาชิก VIP",
    summary: "ใช้ได้ทุกแอปบนแพลตฟอร์ม ไม่จำกัดจำนวนโครงการ ส่งออกและพิมพ์เอกสารได้เต็มสิทธิ์",
    price: { kind: "period" },
    highlights: [
      "ใช้ได้ทุกแอป ไม่ต้องสมัครแยก",
      "ไม่จำกัดจำนวนโครงการ",
      "ส่งออกไฟล์และพิมพ์เอกสารได้"
    ],
    cta: { label: "สนใจสมาชิก VIP", href: "/enterprise" },
    state: "active",
    featured: true
  },
  {
    id: "organization",
    eyebrow: "สำหรับองค์กรและหน่วยงาน",
    name: "องค์กรและหน่วยงาน",
    summary: "หลายผู้ใช้ในหน่วยงานเดียว พร้อมข้อกำหนดจัดซื้อและเงื่อนไขการใช้งานที่ตกลงกันเป็นลายลักษณ์อักษร",
    price: { kind: "quote" },
    highlights: [
      "แจ้งจำนวนผู้ใช้ แอปที่สนใจ และข้อกำหนดจัดซื้อ",
      "ทีมงานจัดทำข้อเสนอที่ตรงกับบริบทการใช้งาน",
      "แบบฟอร์มนี้เป็นการรับรายละเอียดงาน ทีมงานติดต่อกลับก่อนออกใบเสนอราคา"
    ],
    cta: { label: "ขอใบเสนอราคา", href: "/enterprise" },
    state: "active",
    featured: false
  }
] as const;

/**
 * Sold by the day and gone when the day is gone. It is not a membership level, so it is not a
 * column in the comparison and is never divided into a monthly figure to sit beside VIP — that
 * comparison is what made the original 49-baht proposal a plan nobody would ever choose. Its price
 * is the `day_pass` row (ADR 0027), not a field here.
 */
export const dayPass = {
  name: "บัตรรายวัน แยกแอป",
  summary: "มีงานด่วนชิ้นเดียว ยังไม่พร้อมผูกรายเดือน ซื้อเป็นวัน ใช้เฉพาะแอปที่เลือก",
  cta: { label: "สอบถามบัตรรายวัน", href: "/enterprise" }
} as const;

/* -------------------------------------------------------------------------------------------- */
/* Capability table                                                                              */
/* -------------------------------------------------------------------------------------------- */

export const capabilityLabel: Record<Capability, string> = {
  read: "เปิดดูงานที่บันทึกไว้",
  create_project: "สร้างโครงการใหม่",
  edit: "แก้ไขงานที่ค้างอยู่",
  run_ai: "ให้ผู้ช่วยทบทวนงาน",
  export: "ส่งออกไฟล์",
  print: "พิมพ์เอกสาร"
};

export const capabilityOrder: readonly Capability[] = [
  "read",
  "create_project",
  "edit",
  "run_ai",
  "export",
  "print"
];

export type CapabilityRow = { capability: Capability; label: string; allowed: Record<PricingTierId, boolean> };

function representativeEntitlement(tier: PricingTier, now: Date): Entitlement {
  const dayMs = 24 * 60 * 60 * 1000;
  return {
    state: tier.state,
    startsAt: new Date(now.getTime() - dayMs),
    endsAt: new Date(now.getTime() + dayMs),
    limits: tier.state === "trial" ? ESTIMETR_TRIAL_LIMITS : {}
  };
}

/**
 * Derived, not authored. `listCapabilities` is the function the product enforces with, so a change
 * to the entitlement policy moves this table on its own. The project cap is deliberately absent as
 * a number: ADR 0010 holds that no surface before entry names it, and this page is one.
 */
export function pricingCapabilityRows(now = new Date()): CapabilityRow[] {
  return capabilityOrder.map((capability) => ({
    capability,
    label: capabilityLabel[capability],
    allowed: pricingTiers.reduce((acc, tier) => {
      acc[tier.id] = listCapabilities(representativeEntitlement(tier, now), 0, now)[capability];
      return acc;
    }, {} as Record<PricingTierId, boolean>)
  }));
}

/**
 * Stated as a footnote rather than a column: it is not something a reader can choose.
 *
 * Composed from whatever the registry has announced under that access model, and returning null
 * when nothing has been. A footnote exists to explain a particular app; with no app to explain
 * there is nothing to say, and a paragraph about a restriction that never names what is restricted
 * leaves the reader worse off than silence. See ADR 0014.
 */
export function restrictedAccessNote(appNames: readonly string[]): string | null {
  if (appNames.length === 0) return null;
  return `${appNames.join(" และ ")} เปิดให้เฉพาะบุคลากรกรมทางหลวงตามสิทธิ์ที่หน่วยงานกำหนด ไม่ได้เปิดให้สมัครใช้งานทั่วไป`;
}

/**
 * Said when the registry holds no free app, and said again, word for word, when the registry could
 * not be read at all. The two are deliberately indistinguishable to a visitor: a public page has no
 * business reporting an outage, and a stale list recovered from source would be worse than silence
 * because a withdrawn app would reappear every time the database hiccuped.
 */
export const memberFreeAppsPendingNote = "แอปที่สมาชิกใช้ได้ฟรีจะประกาศบนหน้านี้เมื่อเปิดใช้งาน";

/** Marks an app that has been announced but is not open yet, so the card can say so honestly. */
export const appPreparingLabel = "กำลังเตรียมระบบ";

/**
 * ADR 0011 permits stating prices; it does not open payment collection. There is no payment
 * provider in the project and no entitlement state tied to a settled invoice, so a VIP control
 * must not dress itself up as a checkout button.
 */
export const paymentNotYetOpenNote =
  "ขณะนี้ยังไม่เปิดรับชำระเงินผ่านเว็บไซต์ กดเพื่อแจ้งความสนใจ แล้วทีมงานจะติดต่อกลับเพื่อยืนยันสิทธิ์และรอบการใช้งาน";
