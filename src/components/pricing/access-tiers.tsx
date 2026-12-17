"use client";

import { useState } from "react";
import {
  appPreparingLabel,
  dayPass,
  formatBaht,
  memberFreeAppsPendingNote,
  paymentNotYetOpenNote,
  priceUnavailableNote,
  vatInclusiveNote,
  type BillingPeriod,
  type PricingTier,
  type PricingView
} from "@/lib/pricing";
import type { AnnouncedApp } from "@/server/app-registry";
import { Button } from "@/components/platform/button";

type AccessTiersProps = {
  tiers: readonly PricingTier[];
  /**
   * Resolved on the server so a promotion cannot start mid-hydration and change the markup.
   * `null` means the prices could not be read: the page states no figure at all rather than a
   * figure it cannot confirm (ADR 0027), and says one sentence in place of the price.
   */
  pricing: PricingView | null;
  /**
   * The apps an administrator has announced as free. `null` means the registry could not be read,
   * and is rendered exactly like an empty list: the page names no app it cannot currently confirm.
   */
  memberFreeApps: AnnouncedApp[] | null;
};

const PERIOD_LABEL: Record<BillingPeriod, string> = { monthly: "รายเดือน", yearly: "รายปี" };
const PERIOD_SUFFIX: Record<BillingPeriod, string> = { monthly: "/เดือน", yearly: "/ปี" };

export function AccessTiers({ tiers, pricing, memberFreeApps }: AccessTiersProps) {
  const [period, setPeriod] = useState<BillingPeriod>("yearly");
  const selected = pricing ? pricing.vip[period] : null;

  return (
    <>
      {pricing ? (
        <div className="billing-switch" role="group" aria-label="รอบการชำระเงิน">
          {(["monthly", "yearly"] as const).map((option) => (
            <button
              key={option}
              type="button"
              className="billing-switch__option"
              aria-pressed={period === option}
              onClick={() => setPeriod(option)}
            >
              {PERIOD_LABEL[option]}
              {option === "yearly" ? (
                <span className="billing-switch__save">ประหยัด {formatBaht(pricing.saving.baht)} บาท</span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}

      <div className="access-tiers">
        {tiers.map((tier) => (
          <article className={`access-tier${tier.featured ? " access-tier--featured" : ""}`} key={tier.id}>
            <header>
              <p className="eyebrow">{tier.eyebrow}</p>
              <h2>{tier.name}</h2>

              {tier.price.kind === "free_for_days" ? (
                <p className="access-tier__note">ฟรี {tier.price.days} วัน</p>
              ) : null}
              {tier.price.kind === "free" ? <p className="access-tier__note">ฟรี ไม่มีกำหนดสิ้นสุด</p> : null}
              {tier.price.kind === "quote" ? <p className="access-tier__note">ตามข้อเสนอที่จัดทำให้</p> : null}

              {tier.price.kind === "period" && !selected ? (
                <p className="access-tier__note">{priceUnavailableNote}</p>
              ) : null}
              {tier.price.kind === "period" && selected ? (
                <div className="access-tier__price">
                  {selected.promotion ? (
                    <p className="access-tier__was">
                      ปกติ <s>{formatBaht(selected.standard)}</s> บาท · {selected.promotion.label}
                    </p>
                  ) : null}
                  <p className="access-tier__amount">
                    <strong>{formatBaht(selected.payable)}</strong>
                    <span> บาท{PERIOD_SUFFIX[period]}</span>
                  </p>
                  <p className="access-tier__perday">
                    เฉลี่ยวันละ {formatBaht(selected.perDay, 2)} บาท
                    {period === "yearly" ? " · เท่ากับกาแฟหนึ่งแก้ว ใช้ได้ทุกแอป" : null}
                  </p>
                </div>
              ) : null}
            </header>

            <p className="access-tier__summary">{tier.summary}</p>
            <ul className="access-tier__highlights">
              {tier.highlights.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>

            {tier.id === "member_free" ? <MemberFreeApps apps={memberFreeApps} /> : null}

            <Button tone={tier.featured ? "primary" : "quiet"} href={tier.cta.href}>
              {tier.cta.label}
            </Button>
          </article>
        ))}
      </div>

      <div className="day-pass">
        <div>
          <h3>{dayPass.name}</h3>
          <p>{dayPass.summary}</p>
        </div>
        {pricing ? (
          <div className="day-pass__price">
            <strong>{formatBaht(pricing.dayPassBaht)}</strong>
            <span> บาท/วัน</span>
          </div>
        ) : null}
        <Button tone="quiet" href={dayPass.cta.href}>
          {dayPass.cta.label}
        </Button>
      </div>

      {pricing ? <p className="price-note">{vatInclusiveNote}</p> : null}
      <p className="price-note">{paymentNotYetOpenNote}</p>
    </>
  );
}

/**
 * The one part of this card that is data rather than copy. An app appears here because somebody
 * announced it, and stops appearing the moment they withdraw that — which is the whole point of
 * IP-090. An empty registry and an unreadable one produce the same sentence on purpose.
 */
function MemberFreeApps({ apps }: { apps: AnnouncedApp[] | null }) {
  if (!apps || apps.length === 0) {
    return (
      <div className="tier-apps">
        <p className="tier-apps__pending">{memberFreeAppsPendingNote}</p>
      </div>
    );
  }

  return (
    <div className="tier-apps">
      <p className="tier-apps__label">แอปที่ประกาศไว้ตอนนี้</p>
      <ul>
        {apps.map((app) => (
          <li key={app.slug}>
            <span>{app.name}</span>
            {app.open ? null : <em>{appPreparingLabel}</em>}
          </li>
        ))}
      </ul>
    </div>
  );
}
