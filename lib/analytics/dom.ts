/**
 * Stable identifiers for page sections and elements.
 *
 * The browser tracker and the admin heatmap preview both run these functions on the same page, so a
 * section or element key recorded on a visitor's device can be found again in the preview, even when
 * the preview uses a different screen width. Explicit `data-analytics-section` / `data-analytics-id`
 * attributes win; otherwise keys are derived from ids, headings and DOM position.
 */
import { ATTR } from "./constants";
import { cleanLabel } from "./sanitize";

const SECTION_SELECTOR = `[${ATTR.section}], main section, body footer`;
const HEADER_KEY = "header";
const MAX_DEPTH = 12;

export interface SectionRef {
  key: string;
  el: Element;
}

function slug(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/** React `useId` values (":r1:", "«r1»", "_R_...") change between renders and builds, so they are not stable. */
export function isStableId(id: string | null | undefined): id is string {
  if (!id) return false;
  return !/[:«»]/.test(id) && !/^_r_?/i.test(id) && id.length <= 60;
}

/**
 * Heading text with a space between child elements and at line breaks. Headings built from separate parts
 * (<span>For Kids</span><span>Find the right starting point</span>) would otherwise run together in textContent.
 */
function headingText(node: Node): string {
  let out = "";
  node.childNodes.forEach((child) => {
    if (child.nodeType === 3) out += child.textContent ?? "";
    else if (child.nodeType === 1) out += (child as Element).tagName === "BR" ? " " : ` ${headingText(child)} `;
  });
  return out;
}

function rawSectionKey(el: Element, index: number): string {
  const explicit = el.getAttribute(ATTR.section);
  if (explicit) return slug(explicit) || `section-${index + 1}`;
  if (isStableId(el.id)) return slug(el.id);
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy && isStableId(labelledBy)) return slug(labelledBy);
  if (el.tagName === "FOOTER") return "footer";
  const heading = el.querySelector("h1, h2, h3");
  const text = heading ? slug(headingText(heading)) : "";
  if (text) return text;
  return `section-${index + 1}`;
}

/** The outermost tracked sections of a document, in page order, with unique keys. */
export function findSections(doc: Document): SectionRef[] {
  const candidates = Array.from(doc.querySelectorAll(SECTION_SELECTOR)).filter(
    (el) => !el.closest(`[${ATTR.ignore}]`) && !el.closest("header"),
  );
  const outer = candidates.filter((el) => !candidates.some((other) => other !== el && other.contains(el)));
  const seen = new Map<string, number>();
  return outer.map((el, index) => {
    const base = rawSectionKey(el, index);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return { key: count > 1 ? `${base}-${count}` : base, el };
  });
}

/** Section key for any element: its tracked section, "header" for the site header, or "" when outside all sections. */
export function sectionKeyFor(el: Element, sections: SectionRef[]): string {
  if (el.closest("header")) return HEADER_KEY;
  for (const section of sections) if (section.el.contains(el)) return section.key;
  return "";
}

export function sectionElementFor(doc: Document, key: string, sections: SectionRef[]): Element | null {
  if (key === HEADER_KEY) return doc.querySelector("header");
  return sections.find((section) => section.key === key)?.el ?? null;
}

const INTERACTIVE_SELECTOR =
  "a[href], button, input, select, textarea, summary, label, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=switch], [onclick], [tabindex]:not([tabindex='-1'])";

/** The element a visitor "meant" to click: the nearest interactive ancestor, or the target itself. */
export function clickTarget(target: Element): Element {
  return target.closest(`${INTERACTIVE_SELECTOR}, [${ATTR.id}]`) ?? target;
}

export function isInteractive(el: Element, view: Window | null = el.ownerDocument.defaultView): boolean {
  if (el.matches(INTERACTIVE_SELECTOR)) return true;
  try {
    return view?.getComputedStyle(el).cursor === "pointer";
  } catch {
    return false;
  }
}

export type ClickKind = "link" | "nav" | "button" | "image" | "form" | "other";

export function clickKind(el: Element, raw: Element): ClickKind {
  if (el.matches("input, select, textarea, label")) return "form";
  const inNav = !!el.closest("nav, header");
  if (el.matches("a[href]")) {
    if (raw.closest("img, picture, svg") && el.querySelector("img, picture")) return "image";
    return inNav ? "nav" : "link";
  }
  if (el.matches("button, [role=button], summary, [role=tab], [role=menuitem]")) return inNav ? "nav" : "button";
  if (raw.closest("img, picture, video")) return "image";
  return "other";
}

/**
 * A short, stable path from the section root to an element: "@id" for data-analytics-id, "#id" for a stable
 * id, otherwise "tag:n>tag:n" (nth of type). Returns "" when the element is too deep to describe reliably.
 */
export function elementKey(el: Element, root: Element | null): string {
  const parts: string[] = [];
  let node: Element | null = el;
  while (node && node !== root && parts.length < MAX_DEPTH) {
    const analyticsId = node.getAttribute(ATTR.id);
    if (analyticsId) {
      parts.unshift(`@${analyticsId}`);
      return parts.join(">");
    }
    if (isStableId(node.id) && node.tagName !== "SECTION") {
      parts.unshift(`#${node.id}`);
      return parts.join(">");
    }
    const parent: Element | null = node.parentElement;
    if (!parent) break;
    const tag = node.tagName.toLowerCase();
    let n = 1;
    for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (sib.tagName === node.tagName) n += 1;
    }
    parts.unshift(`${tag}:${n}`);
    node = parent;
  }
  if (node !== root && root) return "";
  return parts.join(">");
}

/** Finds an element again from its key. Returns null when the page layout no longer contains it. */
export function resolveElement(doc: Document, root: Element | null, key: string): Element | null {
  if (!key) return root;
  const parts = key.split(">");
  let node: Element | null = root;
  let start = 0;
  const first = parts[0];
  if (first.startsWith("@")) {
    node = doc.querySelector(`[${ATTR.id}="${cssEscape(first.slice(1))}"]`);
    start = 1;
  } else if (first.startsWith("#")) {
    node = doc.getElementById(first.slice(1));
    start = 1;
  }
  for (let i = start; i < parts.length && node; i += 1) {
    const [tag, nStr] = parts[i].split(":");
    const n = Number(nStr);
    let count = 0;
    let found: Element | null = null;
    for (const child of Array.from(node.children)) {
      if (child.tagName.toLowerCase() === tag) {
        count += 1;
        if (count === n) {
          found = child;
          break;
        }
      }
    }
    node = found;
  }
  return node;
}

function cssEscape(value: string): string {
  return value.replace(/["\\]/g, "\\$&");
}

/** A readable label for buttons and links only. Form fields never get a label, so no typed text is ever read. */
export function elementLabel(el: Element): string {
  if (el.matches("input, select, textarea") || el.closest(`[${ATTR.sensitive}]`)) return "";
  const aria = el.getAttribute("aria-label");
  if (aria) return cleanLabel(aria, 40);
  if (el.matches("a[href], button, summary, [role=button], [role=tab], [" + ATTR.id + "]")) {
    return cleanLabel(el.textContent, 40);
  }
  const img = el.closest("img");
  if (img) return cleanLabel(img.getAttribute("alt"), 40);
  return "";
}

/** True when the element, or an ancestor, is position: fixed (the site header and WhatsApp button). */
export function isFixed(el: Element, view: Window | null = el.ownerDocument.defaultView): boolean {
  if (!view) return false;
  for (let node: Element | null = el; node && node !== el.ownerDocument.body; node = node.parentElement) {
    const position = view.getComputedStyle(node).position;
    if (position === "fixed" || position === "sticky") return true;
  }
  return false;
}
