import type { Metadata } from "next";

export const metadata: Metadata = {
  title: { default: "Admin | Sportify Academy", template: "%s | Sportify Admin" },
  robots: { index: false, follow: false, nocache: true },
};

/** The admin panel has its own chrome: no site header, footer, consent banner or tracking. */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-[#f6f8fb]">{children}</div>;
}
