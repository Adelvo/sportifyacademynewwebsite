import type { ReactNode } from "react";
import { AnalyticsProvider } from "@/components/analytics/AnalyticsProvider";
import { ClosingSections } from "@/components/layout/ClosingSections";
import { Footer } from "@/components/layout/Footer";
import { Header } from "@/components/layout/Header";
import { UtmCapture } from "@/components/layout/UtmCapture";
import { WhatsAppButton } from "@/components/layout/WhatsAppButton";
import { JsonLd } from "@/components/ui/JsonLd";
import { ui } from "@/content";
import { localBusinessJsonLd } from "@/lib/jsonld";

/** Header, footer and shared parts of every public page. The admin panel does not use it. */
export function SiteChrome({ children }: { children: ReactNode }) {
  return (
    <>
      <JsonLd data={localBusinessJsonLd} />
      <a
        href="#main"
        className="sr-only rounded-full bg-cyan px-5 py-3 font-bold text-midnight focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-50"
      >
        {ui.skipToContent}
      </a>
      <UtmCapture />
      <Header />
      <main id="main">
        {children}
        <ClosingSections />
      </main>
      <Footer />
      <WhatsAppButton />
      <AnalyticsProvider />
    </>
  );
}
