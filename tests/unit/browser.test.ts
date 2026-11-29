// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { elementKey, findSections, isStableId, resolveElement, sectionKeyFor } from "@/lib/analytics/dom";
import { PageEngagement } from "@/lib/analytics/client/engagement";
import { classifyClick, InteractionTracker, reportFormResult } from "@/lib/analytics/client/interactions";
import { readConsent, saveConsent } from "@/lib/analytics/client/consent";
import type { EngagementPayload } from "@/lib/analytics/types";

// ---- Minimal browser APIs jsdom lacks ----

type IOCallback = (entries: Partial<IntersectionObserverEntry>[]) => void;
const observers: { cb: IOCallback; els: Element[] }[] = [];
class FakeIO {
  els: Element[] = [];
  constructor(public cb: IOCallback) {
    observers.push(this as unknown as { cb: IOCallback; els: Element[] });
  }
  observe(el: Element) {
    this.els.push(el);
  }
  disconnect() {
    this.els = [];
  }
  unobserve() {}
  takeRecords() {
    return [];
  }
}
function intersect(el: Element, ratio: number, visiblePx: number, viewport = 800) {
  for (const o of observers) {
    if (o.els.includes(el)) {
      o.cb([{ target: el, isIntersecting: ratio > 0, intersectionRatio: ratio, intersectionRect: { height: visiblePx } as DOMRectReadOnly, rootBounds: { height: viewport } as DOMRectReadOnly }]);
    }
  }
}
function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  observers.length = 0;
  vi.stubGlobal("IntersectionObserver", FakeIO);
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0) as unknown as number);
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  localStorage.clear();
  document.body.innerHTML = `
    <header><nav><a href="/about" id="nav-about">About</a></nav></header>
    <main>
      <section data-analytics-section="Hero"><h1>Welcome</h1><div><a href="/x" class="cta">Book now</a><button id=":r1:">Menu</button></div></section>
      <section id="prices"><h2>Prices</h2><ul><li>One</li><li><button data-analytics-id="buy">Buy</button></li></ul></section>
      <section aria-labelledby="faq-title"><h2 id="faq-title">FAQ</h2><section><h3>Nested</h3></section></section>
      <section><h2>Why Sportify Academy?</h2><p>Text</p></section>
      <section><h2>Why Sportify Academy?</h2></section>
      <section><p>No heading</p></section>
    </main>
    <footer><a href="mailto:x@y.z">Mail</a></footer>`;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("stable identifiers", () => {
  // Regression (production end-to-end test, Nov 2026): headings made of separate parts ran together
  // ("for-kidsfind-the-right-starting-point").
  it("separates the parts of a heading when naming a section", () => {
    document.body.innerHTML = `<main><section><h2><span><svg></svg>For Kids</span><span>Find the right starting point</span></h2></section>
      <section><h2>Line one<br>line two</h2></section><section><h2>Plain <em>emphasis</em> heading</h2></section></main>`;
    expect(findSections(document).map((s) => s.key)).toEqual(["for-kids-find-the-right-starting-point", "line-one-line-two", "plain-emphasis-heading"]);
  });

  it("finds outermost sections with stable, unique keys", () => {
    const keys = findSections(document).map((s) => s.key);
    expect(keys).toEqual(["hero", "prices", "faq-title", "why-sportify-academy", "why-sportify-academy-2", "section-6", "footer"]);
  });
  it("treats React useId values as unstable", () => {
    expect(isStableId(":r1:")).toBe(false);
    expect(isStableId("«r2»")).toBe(false);
    expect(isStableId("prices")).toBe(true);
  });
  it("round-trips element keys, preferring data-analytics-id and stable ids", () => {
    const sections = findSections(document);
    const hero = sections[0].el;
    const link = document.querySelector(".cta")!;
    const menu = document.querySelector("button")!;
    const buy = document.querySelector("[data-analytics-id=buy]")!;
    expect(elementKey(link, hero)).toBe("div:1>a:1");
    expect(resolveElement(document, hero, "div:1>a:1")).toBe(link);
    expect(elementKey(menu, hero)).toBe("div:1>button:1"); // useId ignored
    expect(elementKey(buy, sections[1].el)).toBe("@buy");
    expect(resolveElement(document, sections[1].el, "@buy")).toBe(buy);
    const nav = document.getElementById("nav-about")!;
    expect(elementKey(nav, document.querySelector("header"))).toBe("#nav-about");
    expect(sectionKeyFor(nav, sections)).toBe("header");
    expect(resolveElement(document, hero, "div:9>a:1")).toBeNull();
  });
  it("keeps resolving after the layout changes around the element", () => {
    const sections = findSections(document);
    const key = elementKey(document.querySelector(".cta")!, sections[0].el);
    sections[0].el.insertBefore(document.createElement("p"), sections[0].el.firstChild);
    expect(resolveElement(document, findSections(document)[0].el, key)?.textContent).toBe("Book now");
  });
});

describe("engagement tracking", () => {
  function setup(level: "full" | "reduced" = "full") {
    let now = 0;
    const sent: EngagementPayload[] = [];
    const tracker = new PageEngagement({ path: "/", level, mouseTracking: true, send: (p) => sent.push(p), now: () => now, acceptSyntheticEvents: true });
    tracker.start();
    const advance = (ms: number, input = true) => {
      for (let t = 0; t < ms; t += 1000) {
        now += 1000;
        if (input) window.dispatchEvent(new Event("keydown"));
        tracker.tick();
      }
    };
    return { tracker, sent, advance, sections: findSections(document) };
  }

  // Regression (production end-to-end test, Nov 2026): on client-side navigation Next.js renders the next page
  // before the page view ends. The browser then clamps the scroll position to the shorter new page and fires a
  // scroll event, and the final snapshot measured the new page: "/" scrolled to 60% was reported as 100%.
  it("measures the page being left, not the next page that is already rendered", async () => {
    vi.useFakeTimers();
    const doc = document.documentElement;
    let height = 6000;
    let scrollY = 0;
    Object.defineProperty(doc, "scrollHeight", { get: () => height, configurable: true });
    Object.defineProperty(window, "scrollY", { get: () => scrollY, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 900, configurable: true });
    window.history.pushState({}, "", "/");
    const sent: EngagementPayload[] = [];
    const tracker = new PageEngagement({ path: "/", level: "full", mouseTracking: true, send: (p) => sent.push(p) });
    tracker.start();
    scrollY = 2700; // (2700 + 900) / 6000 = 60%
    window.dispatchEvent(new Event("scroll"));
    await vi.advanceTimersByTimeAsync(50);
    const mid = tracker.buildPayload(false);
    expect(mid.max_scroll_pct).toBe(60);
    const heroTop = mid.sections.find((x) => x.id === "hero")!.top;
    // Navigation: the URL changes, the next page (2000 px) replaces the DOM, the scroll position is clamped.
    window.history.pushState({}, "", "/about");
    height = 2000;
    scrollY = 1100;
    document.querySelector("main")!.innerHTML = "<section id='next-page'><h2>Next</h2></section>";
    window.dispatchEvent(new Event("scroll"));
    await vi.advanceTimersByTimeAsync(600);
    tracker.finish();
    const final = sent.at(-1)!;
    expect(final.max_scroll_pct).toBe(60);
    expect(final.page_h).toBe(6000);
    expect(final.sections.map((x) => x.id)).not.toContain("next-page");
    expect(final.sections.find((x) => x.id === "hero")!.top).toBe(heroTop);
    window.history.pushState({}, "", "/");
    // @ts-expect-error restore jsdom defaults
    delete doc.scrollHeight;
    // @ts-expect-error restore jsdom defaults
    delete window.scrollY;
  });

  it("counts active time only for visible sections, while the tab is visible", () => {
    const { tracker, advance, sections } = setup();
    intersect(sections[0].el, 0.9, 700);
    intersect(sections[1].el, 0.2, 100); // below both thresholds
    advance(5000);
    let p = tracker.buildPayload(false);
    expect(p.active_ms).toBe(5000);
    expect(p.sections.find((s) => s.id === "hero")).toMatchObject({ ms: 5000, r: 1 });
    expect(p.sections.find((s) => s.id === "prices")).toMatchObject({ ms: 0, r: 0 });
    expect(p.last_section).toBe("hero");

    // A tall section filling most of the screen counts even though only 30% of it is visible.
    intersect(sections[1].el, 0.3, 600);
    advance(2000);
    p = tracker.buildPayload(false);
    expect(p.sections.find((s) => s.id === "prices")).toMatchObject({ ms: 2000, r: 1 });

    setVisibility("hidden");
    advance(10_000);
    expect(tracker.buildPayload(false).active_ms).toBe(7000);
  });

  it("pauses after 30 seconds without input", () => {
    const { tracker, advance, sections } = setup();
    intersect(sections[0].el, 1, 800);
    advance(1000);
    advance(60_000, false);
    // Activity is credited until the inactivity threshold, then stops.
    expect(tracker.buildPayload(false).active_ms).toBe(31_000);
    advance(2000);
    expect(tracker.buildPayload(false).active_ms).toBe(33_000);
  });

  it("sends a snapshot when hidden and a final one on finish, then stops", () => {
    const { tracker, sent, advance, sections } = setup();
    intersect(sections[0].el, 1, 800);
    advance(3000);
    setVisibility("hidden");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ seq: 1, final: false, path: "/" });
    setVisibility("visible");
    advance(2000);
    tracker.finish();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ seq: 2, final: true, active_ms: 5000 });
    expect(sent[1].pv_id).toBe(sent[0].pv_id);
    tracker.finish();
    setVisibility("hidden");
    expect(sent).toHaveLength(2);
  });

  it("caps snapshots per page view", () => {
    const { sent } = setup();
    for (let i = 0; i < 10; i += 1) {
      setVisibility("hidden");
      setVisibility("visible");
    }
    expect(sent.length).toBe(4); // maxSnapshotsPerView - 1, leaving room for the final one
  });

  it("detects rage clicks and dead clicks", async () => {
    vi.useFakeTimers();
    const { tracker } = setup();
    const button = document.querySelector("[data-analytics-id=buy]")!;
    for (let i = 0; i < 3; i += 1) button.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 100, clientY: 100 }));
    await vi.advanceTimersByTimeAsync(1100);
    const p = tracker.buildPayload(false);
    expect(p.click_count).toBe(3);
    expect(p.rage_count).toBe(1);
    expect(p.clicks.every((c) => c.r === 1)).toBe(true);
    expect(p.dead_count).toBe(3);
    expect(p.clicks[0]).toMatchObject({ s: "prices", e: "@buy", k: "button", i: 1, l: "Buy" });
    expect(p.sections.find((s) => s.id === "prices")?.c).toBe(3);
  });

  it("does not report a dead click when the page responds", async () => {
    vi.useFakeTimers();
    const { tracker } = setup();
    const button = document.querySelector("[data-analytics-id=buy]")!;
    button.addEventListener("click", () => button.setAttribute("aria-expanded", "true"));
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 10, clientY: 10 }));
    await vi.advanceTimersByTimeAsync(1100);
    expect(tracker.buildPayload(false).dead_count).toBe(0);
  });

  it("records non-interactive clicks without labels", () => {
    const { tracker } = setup();
    document.querySelector("#prices li")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const c = tracker.buildPayload(false).clicks[0];
    expect(c).toMatchObject({ s: "prices", i: 0, k: "other", l: "" });
  });

  it("samples mouse movement only at the full tracking level", () => {
    const full = setup("full");
    full.tracker.teardown();
    const reduced = setup("reduced");
    window.dispatchEvent(Object.assign(new MouseEvent("pointermove", { clientX: 5, clientY: 5 }), { pointerType: "mouse" }));
    expect(reduced.tracker.buildPayload(false).mouse).toEqual([]);
  });

  it("deduplicates and limits JavaScript errors", () => {
    const errors: string[] = [];
    const tracker = new PageEngagement({ path: "/", level: "full", mouseTracking: false, send: () => {}, onError: (m) => errors.push(m) });
    tracker.start();
    for (const msg of ["a", "a", "b", "c", "d"]) window.dispatchEvent(new ErrorEvent("error", { message: msg }));
    expect(errors).toEqual(["a", "b", "c"]);
    expect(tracker.buildPayload(false).js_errors).toBe(5);
    tracker.teardown();
  });
});

describe("conversion detection", () => {
  // The tracker passes window.location.hostname; jsdom pages live on localhost.
  const host = "localhost";
  function el(html: string): Element {
    const wrap = document.createElement("div");
    wrap.innerHTML = html;
    document.body.appendChild(wrap);
    return wrap.firstElementChild!;
  }
  it.each([
    ['<a href="mailto:info@x.com">Email us</a>', "email_click"],
    ['<a href="tel:+971">Call</a>', "phone_click"],
    ['<a href="https://wa.me/971?text=hi">Chat</a>', "whatsapp_click"],
    ['<a href="https://sportify.academy/brochure.pdf">Brochure</a>', "file_download"],
    ['<a href="https://www.instagram.com/sportify">Instagram</a>', "external_link"],
    ['<a href="/test-my-child" style="background-color: rgb(0, 218, 250); padding-left: 24px">Book a test</a>', "booking_click"],
    ['<a href="/about" style="background-color: rgb(0, 218, 250); padding-left: 24px">Learn more</a>', "cta_click"],
    ['<button data-analytics-conversion="booking">Go</button>', "booking_click"],
  ])("%s → %s", (html, type) => {
    expect(classifyClick(el(html), host)?.type).toBe(type);
  });
  it("ignores plain text links and keeps booking intent on WhatsApp buttons", () => {
    expect(classifyClick(el('<a href="/about">About</a>'), host)).toBeNull();
    expect(classifyClick(el('<a href="https://wa.me/1">Book on WhatsApp</a>'), host)).toMatchObject({ type: "whatsapp_click", booking: true });
  });
});

describe("form tracking", () => {
  it("records starts, abandonment and submission without any field values", () => {
    document.body.innerHTML = `<form data-analytics-form="booking-home"><input name="child_name"><input name="phone"><input name="confirm_url"></form>`;
    const captured: [string, Record<string, unknown>][] = [];
    const tracker = new InteractionTracker((event, props) => captured.push([event, props]), "/");
    tracker.start();
    const [name, phone, honeypot] = Array.from(document.querySelectorAll("input"));
    honeypot.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(captured).toHaveLength(0);
    name.value = "Secret Child Name";
    name.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    phone.value = "+971500000000";
    phone.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    tracker.finish();
    expect(captured.map((c) => c[0])).toEqual(["form_start", "form_abandon"]);
    expect(captured[1][1]).toMatchObject({ form_id: "booking-home", fields_touched: 2, last_field: "phone" });
    const json = JSON.stringify(captured);
    expect(json).not.toContain("Secret");
    expect(json).not.toContain("971500000000");
  });
  it("counts a successful submit as a conversion and not as abandoned", () => {
    document.body.innerHTML = `<form data-analytics-form="contact"><input name="email"></form>`;
    const captured: string[] = [];
    const tracker = new InteractionTracker((event, props) => captured.push(`${event}:${String(props.conversion_type ?? "")}`), "/");
    tracker.start();
    document.querySelector("input")!.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    reportFormResult("contact", false);
    reportFormResult("contact", true);
    tracker.finish();
    expect(captured).toEqual(["form_start:", "form_error:", "conversion:form_submit"]);
  });
  it("emits custom click conversions for configured selectors", () => {
    document.body.innerHTML = `<div class="pricing"><a href="/x">See prices</a></div>`;
    const captured: Record<string, unknown>[] = [];
    const tracker = new InteractionTracker((_e, p) => captured.push(p), "/", [{ name: "Pricing", selector: ".pricing a" }, { name: "Bad", selector: "<<<" }]);
    tracker.onClick(document.querySelector("a")!, "pricing");
    expect(captured).toEqual([{ conversion_type: "custom", custom_name: "Pricing", label: "See prices", section: "pricing", path: "/" }]);
  });
});

describe("consent", () => {
  it("stores choices and never allows recordings without analytics", () => {
    expect(readConsent()).toBeNull();
    const events: unknown[] = [];
    window.addEventListener("sa:consent-change", (e) => events.push((e as CustomEvent).detail));
    saveConsent({ analytics: false, replay: true });
    expect(readConsent()).toMatchObject({ analytics: false, replay: false });
    saveConsent({ analytics: true, replay: false });
    expect(readConsent()).toMatchObject({ analytics: true, replay: false });
    expect(events).toHaveLength(2);
  });
});

describe("tracker guards and event sanitising", () => {
  async function load(env: Record<string, string>) {
    vi.resetModules();
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    return import("@/lib/analytics/client/tracker");
  }
  afterEach(() => vi.unstubAllEnvs());

  it("does not run without a key, on localhost, for admins, in previews or with Do Not Track", async () => {
    expect((await load({ NEXT_PUBLIC_POSTHOG_KEY: "" })).blockedReason()).toBe("not-configured");
    expect((await load({ NEXT_PUBLIC_POSTHOG_KEY: "phc_test" })).blockedReason()).toBe("host"); // jsdom runs on localhost
    const allowed = await load({ NEXT_PUBLIC_POSTHOG_KEY: "phc_test", NEXT_PUBLIC_ANALYTICS_HOSTS: "localhost" });
    expect(allowed.blockedReason()).toBeNull();
    localStorage.setItem("sa_internal_traffic", "1");
    expect(allowed.blockedReason()).toBe("internal");
    localStorage.setItem("sa_internal_traffic", "0");
    expect(allowed.blockedReason()).toBeNull();
    window.history.pushState({}, "", "/?sa_preview=1");
    expect(allowed.blockedReason()).toBe("preview");
    window.history.pushState({}, "", "/admin/analytics");
    expect(allowed.blockedReason()).toBe("excluded-path");
    window.history.pushState({}, "", "/");
    Object.defineProperty(navigator, "doNotTrack", { value: "1", configurable: true });
    expect(allowed.blockedReason()).toBe("browser-opt-out");
    Object.defineProperty(navigator, "doNotTrack", { value: null, configurable: true });
  });

  it("sanitises URLs, drops admin events and enforces the session budget", async () => {
    const { sanitizeEvent } = await load({ NEXT_PUBLIC_POSTHOG_KEY: "phc_test" });
    sessionStorage.clear();
    window.history.pushState({}, "", "/test-my-child?gclid=abc&email=x%40y.z");
    const out = sanitizeEvent({
      uuid: "1",
      event: "$pageview",
      properties: {
        $current_url: "https://sportify.academy/test-my-child?gclid=abc&email=x%40y.z&utm_source=ig#top",
        $pathname: "/test-my-child",
        $referrer: "https://www.google.com/search?q=private+query",
        $session_entry_url: "https://sportify.academy/?token=secret",
        $prev_pageview_pathname: "/reset/me@example.com",
        $initial_person_info: { r: "$direct", u: "https://sportify.academy/?email=a%40b.c" },
        $elements: [1],
      },
      $set_once: { $initial_current_url: "https://sportify.academy/?token=secret" },
    });
    expect(out?.properties.$current_url).toBe("https://sportify.academy/test-my-child?utm_source=ig");
    expect(out?.properties.$referrer).toBe("https://www.google.com/search");
    expect(out?.properties.paid_click_id).toBe(true);
    expect(out?.properties.$session_entry_url).toBe("https://sportify.academy/");
    expect(out?.properties.$prev_pageview_pathname).toBe("/reset/:redacted");
    expect(out?.properties.$initial_person_info).toEqual({ r: "$direct", u: "https://sportify.academy/" });
    expect(out?.properties.$elements).toBeUndefined();
    expect(out?.$set_once?.$initial_current_url).toBe("https://sportify.academy/");
    expect(sanitizeEvent({ uuid: "2", event: "$pageview", properties: { $pathname: "/admin/analytics" } })).toBeNull();
    sessionStorage.setItem("sa_session_events", "400");
    expect(sanitizeEvent({ uuid: "3", event: "conversion", properties: { $pathname: "/" } })).toBeNull();
    // The engagement summary is still allowed, so a long visit is not lost entirely.
    expect(sanitizeEvent({ uuid: "4", event: "page_engagement", properties: { $pathname: "/" } })).not.toBeNull();
    window.history.pushState({}, "", "/");
  });
});
