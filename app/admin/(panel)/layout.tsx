import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin/AdminShell";
import { currentAdmin } from "@/lib/auth/admin";

/** Server-side check on every admin page, in addition to proxy.ts. */
export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const admin = await currentAdmin();
  if (!admin) redirect("/admin/login");
  return <AdminShell user={admin.u}>{children}</AdminShell>;
}
