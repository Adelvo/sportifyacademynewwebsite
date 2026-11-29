import { describe, expect, it, vi } from "vitest";
import { applyLabelRules, validateConversion } from "@/lib/analytics/server/customConversions";
import { int, str, ts } from "@/lib/analytics/server/posthog";
import { BadRequest, parseParams } from "@/lib/analytics/server/request";
import type { InteractionRow } from "@/lib/analytics/aggregate/model";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

describe("HogQL literals", () => {
  it("escapes quotes and backslashes so values cannot break out of a string", () => {
    expect(str("/a'b")).toBe("'/a\\'b'");
    expect(str("x\\' OR 1=1 --")).toBe("'x\\\\\\' OR 1=1 --'");
    expect(ts(new Date("2026-11-01T00:00:00.000Z"))).toBe("toDateTime('2026-11-01T00:00:00Z')");
    expect(int(4.9)).toBe("4");
    expect(() => int(Number.NaN)).toThrow();
  });
});

describe("request parsing", () => {
  const url = (q: string) => new URL(`https://sportify.academy/api/admin/analytics/pages?${q}`);
  it("accepts valid filters and ignores unknown values", () => {
    const p = parseParams(url("range=7d&device=mobile&path=/test-my-child&filter=rage"));
    expect(p.range.preset).toBe("7d");
    expect(p.device).toBe("mobile");
    expect(p.path).toBe("/test-my-child");
    expect(p.filter).toBe("rage");
    const q = parseParams(url("range=x&device=tv&filter=zzz"));
    expect(q).toMatchObject({ device: "all", filter: "all" });
    expect(q.range.preset).toBe("30d");
  });
  it("rejects unsafe paths and malformed funnels", () => {
    expect(() => parseParams(url("path=/a'b"))).toThrow(BadRequest);
    expect(() => parseParams(url("path=https://evil.example"))).toThrow(BadRequest);
    expect(() => parseParams(url(`funnel=${encodeURIComponent("[1]")}`))).toThrow(BadRequest);
    expect(() => parseParams(url(`funnel=${encodeURIComponent(JSON.stringify([{ kind: "page", value: "/x'" }, { kind: "goal" }]))}`))).toThrow(BadRequest);
    const ok = parseParams(url(`funnel=${encodeURIComponent(JSON.stringify([{ kind: "any_page" }, { kind: "conversion", value: "whatsapp_click" }]))}`));
    expect(ok.funnel).toHaveLength(2);
  });
});

describe("custom conversions", () => {
  it("validates names, kinds and matches", () => {
    expect(validateConversion({ name: "Viewed prices", kind: "page_visit", match: "/test-my-child" })).toEqual({ name: "Viewed prices", kind: "page_visit", match: "/test-my-child" });
    expect(validateConversion({ name: "Sub", kind: "page_visit", match: "/early*" })).toMatchObject({ match: "/early*" });
    expect(typeof validateConversion({ name: "x", kind: "page_visit", match: "/a" })).toBe("string");
    expect(typeof validateConversion({ name: "Valid", kind: "nope", match: "/a" })).toBe("string");
    expect(typeof validateConversion({ name: "Valid", kind: "page_visit", match: "no-slash" })).toBe("string");
    expect(typeof validateConversion({ name: "Valid", kind: "element_click", match: "<script>" })).toBe("string");
    expect(validateConversion({ name: "Hero CTA", kind: "element_click", match: "[data-analytics-id=hero-cta]" })).toMatchObject({ kind: "element_click" });
  });
  it("adds custom rows for label rules, once per rule", () => {
    const row: InteractionRow = { t: 1, did: "d", sid: "s", event: "conversion", type: "whatsapp_click", customName: "", booking: true, label: "Book on WhatsApp", section: "", path: "/", formId: "", fieldsTouched: 0, lastField: "", message: "", source: "" };
    const out = applyLabelRules([row], [{ id: 1, name: "Booking", kind: "label_contains", match: "book" }, { id: 2, name: "Other", kind: "label_contains", match: "zzz" }]);
    expect(out).toHaveLength(2);
    expect(out[1]).toMatchObject({ type: "custom", customName: "Booking" });
    expect(applyLabelRules(out, [{ id: 1, name: "Booking", kind: "label_contains", match: "book" }])).toHaveLength(3); // the custom row itself is not matched again
  });
});
