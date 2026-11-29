import type { Metadata, Viewport } from "next";
import { Montserrat } from "next/font/google";
import { site } from "@/content";
import { locale } from "@/lib/i18n";
import "./globals.css";

const montserrat = Montserrat({ subsets: ["latin", "latin-ext"], variable: "--font-hero", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: site.name,
  description: site.description,
};

export const viewport: Viewport = {
  themeColor: "#0A1F33",
};

/** Root layout. The public site's header and footer live in app/(site)/layout.tsx; the admin panel has its own. */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang={locale.lang} dir={locale.dir} className={montserrat.variable}>
      <body>{children}</body>
    </html>
  );
}
