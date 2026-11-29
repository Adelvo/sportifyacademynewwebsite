"use client";

import { useEffect, useState } from "react";
import { consent as text } from "@/content";
import { CONSENT_EVENT, readConsent, saveConsent, type ConsentState } from "@/lib/analytics/client/consent";
import { blockedReason, getController } from "@/lib/analytics/client/tracker";
import { buttonClass } from "../ui/Button";

/** Lets visitors change or withdraw analytics consent at any time. Shown on the Cookie Policy page. */
export function CookiePreferences() {
  const [state, setState] = useState<ConsentState | null>(null);
  const [analytics, setAnalytics] = useState(false);
  const [replay, setReplay] = useState(false);
  const [saved, setSaved] = useState(false);
  const [reason, setReason] = useState<string | null>("server");
  const [anonId, setAnonId] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => {
      const current = readConsent();
      setState(current);
      setAnalytics(current?.analytics ?? false);
      setReplay(current?.replay ?? false);
      setReason(blockedReason());
      // The ID is available shortly after the tracker starts.
      setTimeout(() => setAnonId(getController().anonymousId()), 1500);
    };
    sync();
    window.addEventListener(CONSENT_EVENT, sync);
    return () => window.removeEventListener(CONSENT_EVENT, sync);
  }, []);

  // Preview, framed, admin and local hosts still let visitors store a choice; only these two lock the controls.
  const disabled = reason === "browser-opt-out" || reason === "not-configured";
  let status: string = state?.analytics ? text.statusOn : text.statusOff;
  if (reason === "browser-opt-out") status = text.statusBrowserOptOut;
  else if (reason === "not-configured") status = text.statusUnavailable;

  return (
    <section id="analytics-preferences" className="rounded-2xl border border-line bg-mist p-5">
      <h2 className="text-2xl">{text.preferencesTitle}</h2>
      <p className="mt-2 text-ink-soft" aria-live="polite">
        {status}
      </p>
      <div className="mt-4 space-y-3">
        <label className="flex gap-3">
          <input
            type="checkbox"
            className="mt-1 size-4 accent-cyan-deep"
            checked={analytics}
            disabled={disabled}
            onChange={(e) => {
              setAnalytics(e.target.checked);
              if (!e.target.checked) setReplay(false);
              setSaved(false);
            }}
          />
          <span>
            <span className="block font-bold">{text.analyticsLabel}</span>
            <span className="block text-sm text-ink-soft">{text.analyticsText}</span>
          </span>
        </label>
        <label className="flex gap-3">
          <input
            type="checkbox"
            className="mt-1 size-4 accent-cyan-deep"
            checked={replay && analytics}
            disabled={disabled || !analytics}
            onChange={(e) => {
              setReplay(e.target.checked);
              setSaved(false);
            }}
          />
          <span>
            <span className="block font-bold">{text.replayLabel}</span>
            <span className="block text-sm text-ink-soft">{text.replayText}</span>
          </span>
        </label>
      </div>
      <button
        type="button"
        disabled={disabled}
        className={buttonClass("primary", "mt-5")}
        onClick={() => {
          saveConsent({ analytics, replay });
          setSaved(true);
        }}
      >
        {text.save}
      </button>
      {saved && (
        <p className="mt-3 text-sm font-semibold text-cyan-deep" role="status">
          {text.preferencesSaved}
        </p>
      )}
      {state?.analytics && anonId && (
        <p className="mt-4 text-sm text-ink-soft">
          {text.anonymousIdLabel} <code className="break-all rounded bg-white px-1.5 py-0.5 text-midnight">{anonId}</code>
        </p>
      )}
    </section>
  );
}
