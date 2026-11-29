// Local stand-in for PostHog, used only by the end-to-end tests. It receives the events the real
// posthog-js sends from the browser, and answers the dashboard's HogQL queries from those same events,
// so the tests cover the full loop: visitor browser → events → server queries → dashboard.
import { createServer } from "node:http";
import { gunzipSync } from "node:zlib";

export function startMockPosthog(port) {
  const events = [];
  const rawBodies = [];
  const requests = [];
  const actions = [];
  let nextActionId = 1;

  function decode(req, buf, url) {
    let text = buf;
    const gzipMagic = buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b;
    if (gzipMagic || url.searchParams.get("compression") === "gzip-js" || req.headers["content-encoding"] === "gzip") {
      try {
        text = gunzipSync(buf);
      } catch {
        /* not gzip */
      }
    }
    let str = text.toString("utf8");
    rawBodies.push(str);
    if (str.startsWith("data=")) str = Buffer.from(decodeURIComponent(str.slice(5)), "base64").toString("utf8");
    else if (url.searchParams.get("compression") === "base64" && !str.trimStart().startsWith("{") && !str.trimStart().startsWith("[")) {
      str = Buffer.from(str, "base64").toString("utf8");
    }
    try {
      const parsed = JSON.parse(str);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.batch) ? parsed.batch : [parsed];
      for (const e of list) if (e && e.event) events.push({ ...e, receivedAt: Date.now() });
    } catch {
      /* not JSON */
    }
  }

  const prop = (e, key) => {
    const v = e.properties?.[key];
    if (v === undefined || v === null) return null;
    return typeof v === "object" ? JSON.stringify(v) : v;
  };
  const tsOf = (e) => new Date(e.timestamp || (e.properties?.$time ? e.properties.$time * 1000 : e.receivedAt)).toISOString();
  const did = (e) => e.properties?.distinct_id ?? e.distinct_id ?? "";
  const within = (q, e) => {
    const m = [...q.matchAll(/timestamp (>=|<) toDateTime\('([^']+)'\)/g)];
    const t = Date.parse(tsOf(e));
    return m.every(([, op, iso]) => (op === ">=" ? t >= Date.parse(iso) : t < Date.parse(iso)));
  };
  const sinceFilter = (q, e) => {
    const m = /timestamp >= toDateTime\('([^']+)'\)/.exec(q);
    return !m || Date.parse(tsOf(e)) >= Date.parse(m[1]);
  };

  function query(name, q) {
    const pick = (event) => events.filter((e) => e.event === event && within(q, e)).reverse();
    switch (name) {
      case "sportify_dashboard_pageviews": {
        const cols = ["timestamp", "distinct_id", "sid", "path", "ref_domain", "utm_source", "utm_medium", "utm_campaign", "paid", "browser", "os", "vw", "sw", "sh", "country_code", "country", "region"];
        return { columns: cols, results: pick("$pageview").map((e) => [tsOf(e), did(e), prop(e, "$session_id"), prop(e, "$pathname"), prop(e, "$referring_domain"), prop(e, "utm_source"), prop(e, "utm_medium"), prop(e, "utm_campaign"), prop(e, "paid_click_id"), prop(e, "$browser"), prop(e, "$os"), prop(e, "$viewport_width"), prop(e, "$screen_width"), prop(e, "$screen_height"), "AE", "United Arab Emirates", "Dubai"]) };
      }
      case "sportify_dashboard_engagement":
      case "sportify_dashboard_page_engagement": {
        const pathMatch = /properties\.path = '([^']*)'/.exec(q);
        const cols = ["timestamp", "distinct_id", "sid", "pv_id", "seq", "path", "device_type", "vw", "active_ms", "total_ms", "max_scroll", "sections", "last_section", "click_count", "rage_count", "dead_count", "lcp", "inp", "cls", "fcp", "ttfb", "load_ms", "js_errors", "clicks", "mouse"];
        return {
          columns: cols,
          results: pick("page_engagement")
            .filter((e) => !pathMatch || prop(e, "path") === pathMatch[1])
            .map((e) => cols.map((c) => (c === "timestamp" ? tsOf(e) : c === "distinct_id" ? did(e) : c === "sid" ? prop(e, "$session_id") : c === "max_scroll" ? prop(e, "max_scroll_pct") : c === "vw" ? prop(e, "viewport_w") : prop(e, c)))),
        };
      }
      case "sportify_dashboard_interactions": {
        const names = ["conversion", "form_start", "form_abandon", "form_error", "js_error"];
        const cols = ["timestamp", "distinct_id", "event", "sid", "pathname", "path", "conversion_type", "custom_name", "booking_intent", "label", "section", "form_id", "fields_touched", "last_field", "message", "source", "target_host"];
        return { columns: cols, results: events.filter((e) => names.includes(e.event) && within(q, e)).reverse().map((e) => [tsOf(e), did(e), e.event, prop(e, "$session_id"), prop(e, "$pathname"), ...cols.slice(5).map((c) => prop(e, c))]) };
      }
      case "sportify_dashboard_totals": {
        const pv = pick("$pageview");
        return { columns: ["pageviews", "visitors", "sessions"], results: [[pv.length, new Set(pv.map(did)).size, new Set(pv.map((e) => prop(e, "$session_id"))).size]] };
      }
      case "sportify_dashboard_returning":
        return { columns: ["distinct_id"], results: [] };
      case "sportify_dashboard_recordings":
        return { columns: ["session_id"], results: [] };
      case "sportify_dashboard_realtime": {
        const cols = ["timestamp", "event", "distinct_id", "sid", "pathname", "path", "conversion_type", "label", "ref_domain", "utm_source", "utm_medium", "vw", "device_type", "country"];
        return { columns: cols, results: events.filter((e) => sinceFilter(q, e) && e.event !== "$pageleave").reverse().map((e) => [tsOf(e), e.event, did(e), prop(e, "$session_id"), prop(e, "$pathname"), prop(e, "path"), prop(e, "conversion_type"), prop(e, "label"), prop(e, "$referring_domain"), prop(e, "utm_source"), prop(e, "utm_medium"), prop(e, "$viewport_width"), prop(e, "device_type"), "United Arab Emirates"]) };
      }
      case "sportify_dashboard_usage": {
        const counts = new Map();
        for (const e of events) if (sinceFilter(q, e)) counts.set(e.event, (counts.get(e.event) ?? 0) + 1);
        return { columns: ["event", "c"], results: [...counts] };
      }
      case "sportify_dashboard_usage_recordings":
        return { columns: ["c"], results: [[0]] };
      default:
        return null;
    }
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`);
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const buf = Buffer.concat(chunks);
      requests.push({ method: req.method, path: url.pathname, search: url.search, auth: req.headers.authorization ?? null });
      res.setHeader("Access-Control-Allow-Origin", req.headers.origin ?? "*");
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,OPTIONS");
      if (req.method === "OPTIONS") return res.end();
      const json = (status, body) => {
        res.statusCode = status;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(body));
      };
      if (url.pathname.startsWith("/api/projects/1/")) {
        if (req.headers.authorization !== "Bearer phx_test_key") return json(401, { detail: "bad key" });
        const body = buf.length ? JSON.parse(buf.toString("utf8")) : {};
        if (url.pathname === "/api/projects/1/query/") {
          const out = query(body.name, body.query?.query ?? "");
          return out ? json(200, out) : json(400, { detail: `unknown query ${body.name}` });
        }
        if (url.pathname === "/api/projects/1/actions/" && req.method === "GET") return json(200, { results: actions.filter((a) => !a.deleted) });
        if (url.pathname === "/api/projects/1/actions/" && req.method === "POST") {
          const action = { id: nextActionId++, ...body, created_at: new Date().toISOString() };
          actions.push(action);
          return json(201, action);
        }
        const m = /^\/api\/projects\/1\/actions\/(\d+)\/$/.exec(url.pathname);
        if (m && req.method === "PATCH") {
          const a = actions.find((x) => x.id === Number(m[1]));
          if (a) Object.assign(a, body);
          return json(200, a ?? {});
        }
        return json(404, { detail: "not found" });
      }
      // Ingestion endpoints (/e/, /i/v0/e/, /batch/, /s/ ...), remote config and flags.
      if (req.method === "POST") decode(req, buf, url);
      if (url.pathname.includes("/flags") || url.pathname.includes("/decide")) return json(200, { featureFlags: {}, sessionRecording: false, supportedCompression: [] });
      if (url.pathname.startsWith("/array/")) return json(200, {});
      return json(200, { status: 1 });
    });
  });
  return new Promise((resolve) =>
    server.listen(port, () =>
      resolve({
        events,
        rawBodies,
        requests,
        actions,
        reset() {
          events.length = 0;
          rawBodies.length = 0;
          requests.length = 0;
        },
        close: () => new Promise((r) => server.close(r)),
      }),
    ),
  );
}
