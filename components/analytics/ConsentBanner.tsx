"use client";

import Link from "next/link";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { consent as text } from "@/content";
import { readConsent, saveConsent } from "@/lib/analytics/client/consent";
import { blockedReason } from "@/lib/analytics/client/tracker";
import { buttonClass } from "../ui/Button";

export const OPEN_CONSENT_EVENT = "sa:open-consent";

/**
 * Asks for analytics consent. Shown only where tracking could run (production host, not an admin
 * browser, no Do Not Track / GPC signal) and only until the visitor chooses. Reject is as easy as accept.
 */
const noopSubscribe = () => () => {};

export function ConsentBanner() {
  // False during server rendering and hydration, true afterwards, so the server HTML is the same for everyone.
  const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const [decided, setDecided] = useState(false);
  const [reopened, setReopened] = useState(false);
  const [details, setDetails] = useState(false);
  const [analytics, setAnalytics] = useState(true);
  const [replay, setReplay] = useState(true);
  const id = useId();

  useEffect(() => {
    const reopen = () => {
      const current = readConsent();
      setAnalytics(current?.analytics ?? true);
      setReplay(current?.replay ?? true);
      setDetails(true);
      setReopened(true);
    };
    window.addEventListener(OPEN_CONSENT_EVENT, reopen);
    return () => window.removeEventListener(OPEN_CONSENT_EVENT, reopen);
  }, []);

  const open = mounted && (reopened || (!decided && !blockedReason() && !readConsent()));
  if (!open) return null;

  const choose = (choice: { analytics: boolean; replay: boolean }) => {
    saveConsent(choice);
    setDecided(true);
    setReopened(false);
  };

  return (
    <section
      aria-label={text.bannerLabel}
      data-analytics-ignore=""
      className="fixed inset-x-3 bottom-3 z-40 max-h-[85vh] overflow-y-auto rounded-2xl border border-line bg-white p-5 text-midnight shadow-2xl sm:inset-x-auto sm:start-6 sm:bottom-6 sm:max-w-md"
    >
      <h2 className="text-lg">{text.title}</h2>
      <p className="mt-2 text-sm text-ink-soft">
        {text.text}{" "}
        <Link href="/cookies" className="font-semibold text-cyan-deep underline underline-offset-2">
          {text.policyLink}
        </Link>
      </p>

      {details && (
        <fieldset className="mt-4 space-y-3">
          <label htmlFor={`${id}-a`} className="flex gap-3 rounded-xl border border-line p-3">
            <input
              id={`${id}-a`}
              type="checkbox"
              className="mt-1 size-4 accent-cyan-deep"
              checked={analytics}
              onChange={(e) => {
                setAnalytics(e.target.checked);
                if (!e.target.checked) setReplay(false);
              }}
            />
            <span>
              <span className="block text-sm font-bold">{text.analyticsLabel}</span>
              <span className="block text-sm text-ink-soft">{text.analyticsText}</span>
            </span>
          </label>
          <label htmlFor={`${id}-r`} className={`flex gap-3 rounded-xl border border-line p-3 ${analytics ? "" : "opacity-50"}`}>
            <input
              id={`${id}-r`}
              type="checkbox"
              className="mt-1 size-4 accent-cyan-deep"
              checked={replay && analytics}
              disabled={!analytics}
              onChange={(e) => setReplay(e.target.checked)}
            />
            <span>
              <span className="block text-sm font-bold">{text.replayLabel}</span>
              <span className="block text-sm text-ink-soft">{text.replayText}</span>
            </span>
          </label>
        </fieldset>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2">
        {details ? (
          <button type="button" className={buttonClass("primary", "col-span-2 min-h-11 py-2 text-sm")} onClick={() => choose({ analytics, replay })}>
            {text.save}
          </button>
        ) : (
          <>
            <button type="button" className={buttonClass("primary", "min-h-11 px-3 py-2 text-sm")} onClick={() => choose({ analytics: true, replay: true })}>
              {text.accept}
            </button>
            <button type="button" className={buttonClass("outlineDark", "min-h-11 px-3 py-2 text-sm")} onClick={() => choose({ analytics: false, replay: false })}>
              {text.reject}
            </button>
            <button type="button" className="col-span-2 py-1 text-sm font-semibold text-cyan-deep underline underline-offset-2" onClick={() => setDetails(true)}>
              {text.choose}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
