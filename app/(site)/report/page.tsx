import type { Metadata } from "next";
import { ExternalButton, WhatsAppIcon } from "@/components/ui/Button";
import { Section } from "@/components/ui/Section";
import { reportPage } from "@/content";
import { whatsappUrlForPath } from "@/lib/links";
import { pageMetadata } from "@/lib/seo";

// Parents arrive from a QR code, so this page stays out of search results.
export const metadata: Metadata = pageMetadata(reportPage.meta, { noindex: true });

/** Parents request their child's report on WhatsApp. The message is pre-filled from content/en/whatsapp.ts. */
export default function ReportPage() {
  return (
    <Section tone="midnight" className="py-10! sm:py-16!">
      <div className="mx-auto max-w-2xl">
        <h1 className="text-4xl sm:text-5xl">{reportPage.headline}</h1>
        <p className="mt-4 text-lg text-on-midnight-soft">{reportPage.text}</p>
        <ul className="mt-4 list-disc space-y-1 ps-6 text-lg text-on-midnight-soft">
          {reportPage.details.map((detail) => (
            <li key={detail}>{detail}</li>
          ))}
        </ul>
        <ExternalButton href={whatsappUrlForPath(reportPage.meta.path)} variant="whatsapp" className="mt-8">
          <WhatsAppIcon />
          {reportPage.button}
        </ExternalButton>
      </div>
    </Section>
  );
}
