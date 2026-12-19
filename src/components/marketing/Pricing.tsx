"use client";

import { useTranslation } from "@/lib/i18n/provider";
import { Reveal } from "@/components/marketing/Reveal";
import { CtaButton } from "@/components/marketing/CtaButton";
import { SectionHeading } from "@/components/marketing/SectionHeading";
import { planPriceText, type PublicPrices } from "@/lib/billing/public-prices";

/**
 * The three public plans (Basic, Standard, Pro). Their prices are Stripe's (src/lib/billing/catalog.ts,
 * the lookup keys the checkout charges); when they can't be read, each card says to ask instead.
 * Custom plans are offered in person, so only the fine print mentions them.
 */
export function Pricing({ prices }: { prices: PublicPrices | null }) {
  const { t, locale } = useTranslation();

  return (
    <section id="pricing" className="bg-primary py-20 text-white lg:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          title={t.pricing.heading}
          subtitle={t.pricing.subheading}
          tone="light"
        />

        <div className="mx-auto mt-12 grid max-w-lg grid-cols-1 gap-6 lg:max-w-none lg:grid-cols-3">
          {t.pricing.plans.map((plan, i) => (
            <Reveal key={plan.name} delay={i * 100} className="min-w-0 h-full">
              <div
                className={`flex h-full flex-col overflow-hidden rounded-3xl bg-background text-foreground shadow-2xl ${
                  plan.popular ? "ring-4 ring-accent" : ""
                }`}
              >
                <div className="bg-surface px-8 py-8 text-center">
                  <div className="flex items-center justify-center gap-2">
                    <p className="text-sm font-bold uppercase tracking-widest text-accent">
                      {plan.name}
                    </p>
                    {plan.popular && (
                      <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-bold text-accent-foreground">
                        {t.pricing.popularLabel}
                      </span>
                    )}
                  </div>
                  <p className="mt-3 text-pretty text-sm text-muted lg:min-h-10">{plan.tagline}</p>
                  <PlanPrice
                    price={planPriceText(prices, plan.plan, locale)}
                    labels={t.pricing}
                  />
                </div>

                <div className="flex flex-1 flex-col px-8 py-8">
                  <p className="text-sm font-bold uppercase tracking-wide text-muted">
                    {plan.includedHeading}
                  </p>
                  <ul className="mb-8 mt-5 space-y-3">
                    {plan.included.map((feature) => (
                      <li key={feature} className="flex gap-3">
                        <svg
                          className="mt-0.5 h-5 w-5 flex-shrink-0 text-accent"
                          viewBox="0 0 20 20"
                          fill="currentColor"
                          aria-hidden="true"
                        >
                          <path
                            fillRule="evenodd"
                            d="M16.7 5.3a1 1 0 0 1 0 1.4l-7.5 7.5a1 1 0 0 1-1.4 0l-3.5-3.5a1 1 0 1 1 1.4-1.4l2.8 2.79 6.8-6.79a1 1 0 0 1 1.4 0Z"
                            clipRule="evenodd"
                          />
                        </svg>
                        <span className="min-w-0 text-pretty leading-relaxed text-foreground">
                          {feature}
                        </span>
                      </li>
                    ))}
                  </ul>

                  {/* TODO: point this CTA at the real destination (contact form,
                      Calendly/booking link, or mailto:). Currently scrolls to #contact. */}
                  <CtaButton href="#contact" className="mt-auto w-full">
                    {t.pricing.cta}
                  </CtaButton>
                </div>
              </div>
            </Reveal>
          ))}
        </div>

        <p className="mx-auto mt-10 max-w-2xl text-pretty text-center text-sm text-white/70">
          {t.pricing.fineprint}
        </p>
      </div>
    </section>
  );
}

/** A card's price: the setup fee large and the monthly fee under it, or "ask us" when Stripe's prices can't be read. */
function PlanPrice({
  price,
  labels,
}: {
  price: { monthly: string; setup: string | null } | null;
  labels: { setupLabel: string; monthlyLabel: string; askLabel: string; noSetupLabel: string };
}) {
  if (!price) {
    return (
      <p data-testid="plan-price" className="mt-4 text-2xl font-extrabold text-primary lg:min-h-[5.5rem] lg:content-center">
        {labels.askLabel}
      </p>
    );
  }
  if (!price.setup) {
    return (
      <div data-testid="plan-price">
        <div className="mt-4 flex flex-wrap items-end justify-center gap-x-2 gap-y-1">
          <span className="text-5xl font-extrabold text-primary">{price.monthly}</span>
          <span className="mb-1.5 text-muted">{labels.monthlyLabel}</span>
        </div>
        <p className="mt-2 text-lg text-muted">{labels.noSetupLabel}</p>
      </div>
    );
  }
  return (
    <div data-testid="plan-price">
      <div className="mt-4 flex flex-wrap items-end justify-center gap-x-2 gap-y-1">
        <span className="text-5xl font-extrabold text-primary">{price.setup}</span>
        <span className="mb-1.5 text-muted">{labels.setupLabel}</span>
      </div>
      <p className="mt-2 text-lg text-primary">
        <span className="font-bold">{price.monthly}</span>{" "}
        <span className="text-muted">{labels.monthlyLabel}</span>
      </p>
    </div>
  );
}
