"use client";

import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { BrandLogo } from "../ui/BrandLogo";
import { buttonClass } from "../ui/Button";

export function LoginForm({ configured }: { configured: boolean }) {
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: form.get("username"), password: form.get("password") }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "Sign-in failed");
        return;
      }
      const next = params.get("next") ?? "";
      // Only same-site admin paths are allowed as a redirect target.
      window.location.href = /^\/admin(\/|$|\?)/.test(next) && !next.startsWith("//") ? next : "/admin/analytics";
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full max-w-sm rounded-2xl bg-white p-7 shadow-2xl">
      <BrandLogo alt="Sportify Academy" className="h-12 w-auto" />
      <h1 className="mt-6 text-2xl">Admin sign in</h1>
      <p className="mt-1 text-sm text-ink-soft">Website analytics for Sportify Academy.</p>
      {!configured && (
        <p className="mt-4 rounded-lg border border-amber-400 bg-amber-50 p-3 text-sm text-amber-950">
          Sign-in is not set up yet. Set <code>ADMIN_PASSWORD_HASH</code> and <code>ADMIN_SESSION_SECRET</code> (see README).
        </p>
      )}
      <form onSubmit={onSubmit} className="mt-6 space-y-4">
        <label className="block text-sm font-semibold">
          Username
          <input name="username" autoComplete="username" required className="mt-1 block h-11 w-full rounded-xl border-2 border-line px-3 font-normal" />
        </label>
        <label className="block text-sm font-semibold">
          Password
          <input name="password" type="password" autoComplete="current-password" required className="mt-1 block h-11 w-full rounded-xl border-2 border-line px-3 font-normal" />
        </label>
        {error && (
          <p role="alert" className="text-sm font-semibold text-red-700">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy || !configured} className={buttonClass("primary", "w-full")}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}
