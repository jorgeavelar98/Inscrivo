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

export default function Home() {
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
        <Pricing />
        <div className="sections-surface-first">
          <Faq />
          <Founder />
          <Contact />
        </div>
      </main>
      <Footer />
    </>
  );
}
