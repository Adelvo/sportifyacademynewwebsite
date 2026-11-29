/**
 * Conversion and form tracking. Only element types, labels and field *names* are recorded: never values.
 */
import { ATTR, BOOKING_TEXT, DOWNLOAD_EXTENSIONS, EVENTS, type ConversionType } from "../constants";
import { elementLabel } from "../dom";
import { hostOf } from "../sanitize";

export type Capture = (event: string, properties: Record<string, unknown>) => void;

export const FORM_RESULT_EVENT = "sa:form-result";

/** For a form to call after it is sent. The site currently has no forms. Safe to call when analytics is off. */
export function reportFormResult(formId: string, ok: boolean): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(FORM_RESULT_EVENT, { detail: { formId, ok } }));
}

function looksLikeButton(el: Element): boolean {
  if (el.hasAttribute(ATTR.cta)) return true;
  if (!el.matches("a[href], button")) return false;
  if (el.matches("button[type=submit], input[type=submit]")) return false;
  const view = el.ownerDocument.defaultView;
  if (!view) return false;
  const style = view.getComputedStyle(el);
  const bg = style.backgroundColor;
  const hasBg = bg !== "" && bg !== "transparent" && !/rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0\s*\)/.test(bg);
  const hasBorder = parseFloat(style.borderTopWidth) >= 2 && style.borderTopStyle !== "none";
  const padded = parseFloat(style.paddingLeft) >= 12;
  return (hasBg || hasBorder) && padded;
}

export function classifyClick(el: Element, siteHost: string): { type: ConversionType; booking: boolean; host?: string } | null {
  const explicit = el.closest(`[${ATTR.conversion}]`)?.getAttribute(ATTR.conversion);
  const label = elementLabel(el);
  const booking = BOOKING_TEXT.test(label) || explicit === "booking";
  const anchor = el.closest("a[href]") as HTMLAnchorElement | null;
  if (anchor) {
    const href = anchor.getAttribute("href") ?? "";
    if (href.startsWith("mailto:")) return { type: "email_click", booking };
    if (href.startsWith("tel:")) return { type: "phone_click", booking };
    const host = hostOf(anchor.href);
    if (/(^|\.)(wa\.me|whatsapp\.com)$/.test(host)) return { type: "whatsapp_click", booking };
    let pathname = "";
    try {
      pathname = new URL(anchor.href).pathname;
    } catch {
      /* ignore */
    }
    if (anchor.hasAttribute("download") || DOWNLOAD_EXTENSIONS.test(pathname)) return { type: "file_download", booking, host };
    if (explicit === "booking" || (booking && looksLikeButton(anchor))) return { type: "booking_click", booking: true, host };
    if (host && host !== siteHost.replace(/^www\./, "")) return { type: "external_link", booking, host };
  }
  if (explicit === "booking") return { type: "booking_click", booking: true };
  if (explicit) return { type: "cta_click", booking };
  if (looksLikeButton(el)) return { type: booking ? "booking_click" : "cta_click", booking };
  return null;
}

interface FormState {
  started: boolean;
  submitted: boolean;
  fields: Set<string>;
  lastField: string;
}

const HONEYPOT = /confirm_url/;

export class InteractionTracker {
  private readonly forms = new Map<string, FormState>();
  private readonly cleanups: (() => void)[] = [];

  constructor(
    private readonly capture: Capture,
    private readonly path: string,
    private readonly customSelectors: { name: string; selector: string }[] = [],
  ) {}

  start(): void {
    const onFocus = (event: FocusEvent) => this.onFocus(event);
    const onResult = (event: Event) => this.onFormResult((event as CustomEvent<{ formId: string; ok: boolean }>).detail);
    document.addEventListener("focusin", onFocus, true);
    window.addEventListener(FORM_RESULT_EVENT, onResult);
    this.cleanups.push(
      () => document.removeEventListener("focusin", onFocus, true),
      () => window.removeEventListener(FORM_RESULT_EVENT, onResult),
    );
  }

  /** Called by the engagement tracker for every click. */
  onClick(target: Element, section: string): void {
    const result = classifyClick(target, window.location.hostname);
    if (result) {
      this.capture(EVENTS.conversion, {
        conversion_type: result.type,
        booking_intent: result.booking,
        label: elementLabel(target),
        section,
        path: this.path,
        target_host: result.host,
      });
    }
    for (const custom of this.customSelectors) {
      let match = false;
      try {
        match = !!target.closest(custom.selector);
      } catch {
        match = false; // Invalid selector from settings: ignore.
      }
      if (match) {
        this.capture(EVENTS.conversion, {
          conversion_type: "custom",
          custom_name: custom.name,
          label: elementLabel(target),
          section,
          path: this.path,
        });
      }
    }
  }

  /** Sends `form_abandon` for every form that was started but not submitted. Called when the page view ends. */
  finish(): void {
    for (const [formId, state] of this.forms) {
      if (state.started && !state.submitted) {
        this.capture(EVENTS.formAbandon, {
          form_id: formId,
          path: this.path,
          fields_touched: state.fields.size,
          last_field: state.lastField,
        });
      }
    }
    this.forms.clear();
    this.cleanups.forEach((fn) => fn());
    this.cleanups.length = 0;
  }

  private formIdFor(form: HTMLFormElement): string {
    const explicit = form.getAttribute(ATTR.form) || form.getAttribute("name") || (form.id && !/[:«»]/.test(form.id) ? form.id : "");
    if (explicit) return explicit.slice(0, 60);
    const index = Array.from(document.forms).indexOf(form);
    return `${this.path}#form-${index + 1}`;
  }

  private onFocus(event: FocusEvent): void {
    const field = event.target;
    if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)) return;
    const form = field.form;
    if (!form || HONEYPOT.test(field.name)) return;
    const formId = this.formIdFor(form);
    let state = this.forms.get(formId);
    if (!state) {
      state = { started: false, submitted: false, fields: new Set(), lastField: "" };
      this.forms.set(formId, state);
    }
    const name = (field.name || field.type || "field").slice(0, 40);
    state.fields.add(name);
    state.lastField = name;
    if (!state.started) {
      state.started = true;
      this.capture(EVENTS.formStart, { form_id: formId, path: this.path });
    }
  }

  private onFormResult(detail: { formId: string; ok: boolean }): void {
    const state = this.forms.get(detail.formId);
    if (detail.ok) {
      if (state) state.submitted = true;
      this.capture(EVENTS.conversion, { conversion_type: "form_submit", form_id: detail.formId, path: this.path, section: "" });
    } else {
      this.capture(EVENTS.formError, { form_id: detail.formId, path: this.path, fields_touched: state?.fields.size ?? 0 });
    }
  }
}
