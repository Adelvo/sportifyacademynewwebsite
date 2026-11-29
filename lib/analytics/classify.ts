/** Traffic channel classification. Pure, so the server and the tests share it. */

export const CHANNELS = ["Direct", "Organic search", "Paid advertising", "Social media", "Email", "Referral", "Internal"] as const;
export type Channel = (typeof CHANNELS)[number];

const SEARCH = /(^|\.)(google|bing|yahoo|duckduckgo|baidu|yandex|ecosia|qwant|naver|seznam|brave|startpage|search\.aol)\./i;
const SOCIAL =
  /(^|\.)(facebook|fb|instagram|t\.co|twitter|x\.com|linkedin|lnkd\.in|youtube|youtu\.be|tiktok|pinterest|reddit|snapchat|threads|whatsapp|wa\.me|telegram|messenger)\b/i;
const EMAIL_HOSTS = /(^|\.)(mail\.google|outlook\.live|mail\.yahoo|mail\.proton|webmail)\./i;
const PAID_MEDIUM = /^(cpc|ppc|paid|paidsearch|paid_search|paid-social|paid_social|paidsocial|display|cpm|banner|ads?|retargeting)$/i;
const SOCIAL_MEDIUM = /^(social|social-network|social_media|sm|organic_social)$/i;
const EMAIL_MEDIUM = /^(e-?mail|newsletter)$/i;

export interface SourceInput {
  referringDomain?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  paidClickId?: boolean | null;
  /** The site's own host, so internal referrers are not "Referral". */
  siteHost?: string;
}

export function classifyChannel(input: SourceInput): Channel {
  const domain = normaliseDomain(input.referringDomain);
  const medium = (input.utmMedium ?? "").trim();
  const source = (input.utmSource ?? "").trim().toLowerCase();

  if (input.paidClickId || PAID_MEDIUM.test(medium)) return "Paid advertising";
  if (EMAIL_MEDIUM.test(medium) || source === "newsletter" || EMAIL_HOSTS.test(domain)) return "Email";
  if (SOCIAL_MEDIUM.test(medium)) return "Social media";
  if (medium === "organic") return "Organic search";
  if (source && !domain) {
    if (SEARCH.test(`${source}.`)) return "Organic search";
    if (SOCIAL.test(source)) return "Social media";
    return "Referral";
  }
  if (!domain) return "Direct";
  if (input.siteHost && normaliseDomain(input.siteHost) === domain) return "Internal";
  if (SEARCH.test(domain)) return "Organic search";
  if (SOCIAL.test(domain)) return "Social media";
  return "Referral";
}

export function normaliseDomain(domain: string | null | undefined): string {
  if (!domain || domain === "$direct") return "";
  return domain.toLowerCase().replace(/^www\./, "").trim();
}
