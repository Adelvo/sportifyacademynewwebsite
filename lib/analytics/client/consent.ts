import { CONSENT_VERSION, STORAGE } from "../constants";

export interface ConsentState {
  /** Anonymous usage analytics (page views, sections, clicks, performance). */
  analytics: boolean;
  /** Session recording, with all form input and marked text masked. Needs analytics too. */
  replay: boolean;
  v: number;
  /** When the choice was made (ISO). */
  at: string;
}

export const CONSENT_EVENT = "sa:consent-change";

export function readConsent(): ConsentState | null {
  try {
    const raw = window.localStorage.getItem(STORAGE.consent);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ConsentState;
    if (parsed.v !== CONSENT_VERSION) return null;
    return { ...parsed, replay: parsed.analytics && parsed.replay };
  } catch {
    return null;
  }
}

export function saveConsent(choice: { analytics: boolean; replay: boolean }): ConsentState {
  const state: ConsentState = {
    analytics: choice.analytics,
    replay: choice.analytics && choice.replay,
    v: CONSENT_VERSION,
    at: new Date().toISOString(),
  };
  try {
    window.localStorage.setItem(STORAGE.consent, JSON.stringify(state));
  } catch {
    /* Storage blocked: the choice applies to this page only. */
  }
  window.dispatchEvent(new CustomEvent<ConsentState>(CONSENT_EVENT, { detail: state }));
  return state;
}

/** Global Privacy Control or Do Not Track count as a refusal. No banner is shown and nothing is tracked. */
export function browserOptOut(): boolean {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
  const win = window as Window & { doNotTrack?: string };
  return nav.globalPrivacyControl === true || nav.doNotTrack === "1" || win.doNotTrack === "1" || nav.msDoNotTrack === "1";
}

export function isInternalBrowser(): boolean {
  try {
    return window.localStorage.getItem(STORAGE.internal) === "1";
  } catch {
    return false;
  }
}

/** "1" = excluded, "0" = an admin chose to include this browser again. */
export function markInternalBrowser(on: boolean): void {
  try {
    window.localStorage.setItem(STORAGE.internal, on ? "1" : "0");
  } catch {
    /* ignore */
  }
}

/** Called when an admin signs in: excludes the browser unless they explicitly included it again. */
export function excludeAdminBrowser(): void {
  try {
    if (window.localStorage.getItem(STORAGE.internal) !== "0") window.localStorage.setItem(STORAGE.internal, "1");
  } catch {
    /* ignore */
  }
}
