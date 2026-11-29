import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { LoginForm } from "@/components/admin/LoginForm";
import { adminConfigured, currentAdmin } from "@/lib/auth/admin";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage() {
  if (await currentAdmin()) redirect("/admin/analytics");
  return (
    <main className="grid min-h-screen place-items-center bg-midnight px-4 py-10">
      <Suspense fallback={null}>
        <LoginForm configured={adminConfigured()} />
      </Suspense>
    </main>
  );
}
