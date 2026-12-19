"use client";

import { useEffect } from "react";
import { useTranslation } from "@/lib/i18n/provider";
import { appUrl, marketingUrl } from "@/lib/brand";
import { Wordmark } from "@/components/ui/Wordmark";
import { CtaButton } from "@/components/marketing/CtaButton";
import { LanguageToggle } from "@/components/marketing/LanguageToggle";

/**
 * "Preordy is now Inscrivo": the page preordy.com shows. Its links are absolute, since on
 * preordy.com a relative link would only come back to this page.
 */
export function PreordyMoved() {
  const { t } = useTranslation();
  const copy = t.preordyMoved;

  useEffect(() => {
    document.title = copy.title;
  }, [copy.title]);

  return (
    <div className="flex min-h-dvh flex-col bg-primary text-white">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-4 py-5 sm:px-6">
        <Wordmark tone="light" />
        <LanguageToggle />
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 pb-16 pt-6 sm:px-6">
        <h1 className="text-balance text-4xl font-extrabold tracking-tight sm:text-5xl">{copy.title}</h1>
        <p className="mt-5 max-w-2xl text-pretty text-lg leading-relaxed text-white/80">{copy.body}</p>

        <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <section className="min-w-0 rounded-2xl bg-white/5 p-6 ring-1 ring-white/10">
            <h2 className="text-lg font-bold">{copy.customersHeading}</h2>
            <p className="mt-2 text-pretty leading-relaxed text-white/75">{copy.customersBody}</p>
          </section>
          <section className="min-w-0 rounded-2xl bg-white/5 p-6 ring-1 ring-white/10">
            <h2 className="text-lg font-bold">{copy.ownersHeading}</h2>
            <p className="mt-2 text-pretty leading-relaxed text-white/75">{copy.ownersBody}</p>
          </section>
        </div>

        <div className="mt-10 flex flex-col gap-3 sm:flex-row">
          <CtaButton href={appUrl("/")}>{copy.ownersCta}</CtaButton>
          <CtaButton href={marketingUrl("/")} variant="secondary">
            {copy.visitCta}
          </CtaButton>
        </div>
      </main>
    </div>
  );
}
