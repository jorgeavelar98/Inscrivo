"use client";

import { useTranslation } from "@/lib/i18n/provider";
import { Reveal } from "@/components/marketing/Reveal";
import { CtaButton } from "@/components/marketing/CtaButton";
import { SectionHeading } from "@/components/marketing/SectionHeading";

/**
 * The three public plans (Basic, Standard, Pro). Their prices are copy in src/lib/translations.ts
 * and must match the live Stripe prices the billing code charges (lookup keys in
 * src/lib/billing/plans.ts). Custom plans are offered in person, so only the fine print mentions them.
 */
export function Pricing() {
  const { t } = useTranslation();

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
                  <div className="mt-4 flex flex-wrap items-end justify-center gap-x-2 gap-y-1">
                    <span className="text-5xl font-extrabold text-primary">
                      {plan.setupPrice}
                    </span>
                    <span className="mb-1.5 text-muted">{t.pricing.setupLabel}</span>
                  </div>
                  <p className="mt-2 text-lg text-primary">
                    <span className="font-bold">{plan.monthlyPrice}</span>{" "}
                    <span className="text-muted">{t.pricing.monthlyLabel}</span>
                  </p>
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
