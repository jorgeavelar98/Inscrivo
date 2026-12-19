import { Navbar } from "@/components/marketing/Navbar";
import { Hero } from "@/components/marketing/Hero";
import { ValueProps } from "@/components/marketing/ValueProps";
import { HowItWorks } from "@/components/marketing/HowItWorks";
import { FeatureShowcase } from "@/components/marketing/FeatureShowcase";
import { Pricing } from "@/components/marketing/Pricing";
import { Faq } from "@/components/marketing/Faq";
import { Founder } from "@/components/marketing/Founder";
import { Contact } from "@/components/marketing/Contact";
import { Footer } from "@/components/marketing/Footer";
import { publicPrices } from "@/lib/billing/catalog";

// Prerendered, and regenerated at most every 5 minutes: the prices come from Stripe (kept an hour,
// expired at once from /ops), so a page built while Stripe was unreachable doesn't stay that way.
export const revalidate = 300;

export default async function Home() {
  const prices = await publicPrices();
  return (
    <>
      <Navbar />
      <main className="flex-1">
        <Hero />
        <div className="sections-light-first">
          <ValueProps />
          <HowItWorks />
          <FeatureShowcase />
        </div>
        <Pricing prices={prices} />
        <div className="sections-surface-first">
          <Faq prices={prices} />
          <Founder />
          <Contact />
        </div>
      </main>
      <Footer />
    </>
  );
}
