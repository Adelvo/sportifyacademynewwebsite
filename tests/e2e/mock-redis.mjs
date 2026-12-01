// Local stand-in for Upstash Redis's REST API, used only by the end-to-end tests. It speaks the same wire format
// (POST a JSON array of command arguments, Bearer token, `{ result }` or `{ error }`) and implements the few
// commands the app uses, including the app's own rate-limit script (EVAL), so the shared-store code path is
// exercised over HTTP exactly as in production.
import { createServer } from "node:http";

export function startMockRedis(port, token) {
  const data = new Map(); // key -> { value, expires }
  const commands = [];
  const live = (k) => {
    const v = data.get(k);
    if (v && v.expires !== null && v.expires <= Date.now()) data.delete(k);
    return data.get(k);
  };
  let failing = false;

  function run(args) {
    const [cmd, ...rest] = args;
    switch (String(cmd).toUpperCase()) {
      case "GET":
        return live(rest[0])?.value ?? null;
      case "SET": {
        const px = rest.findIndex((x) => String(x).toUpperCase() === "PX");
        data.set(rest[0], { value: String(rest[1]), expires: px >= 0 ? Date.now() + Number(rest[px + 1]) : null });
        return "OK";
      }
      case "DEL":
        return rest.reduce((n, k) => n + (data.delete(k) ? 1 : 0), 0);
      case "EVAL": {
        const [script, numKeys, ...more] = rest;
        if (!String(script).includes("INCR")) throw new Error("unknown script");
        const keys = more.slice(0, Number(numKeys));
        const argv = more.slice(Number(numKeys)).map(Number);
        for (let i = 0; i < keys.length; i += 1) {
          const c = Number(live(keys[i])?.value ?? 0);
          if (c >= argv[i * 2]) {
            const v = live(keys[i]);
            return [0, i + 1, v?.expires ? v.expires - Date.now() : -1];
          }
        }
        keys.forEach((k, i) => {
          const v = live(k);
          if (v) v.value = String(Number(v.value) + 1);
          else data.set(k, { value: "1", expires: Date.now() + argv[i * 2 + 1] });
        });
        return [1, 0, 0];
      }
      default:
        throw new Error(`unsupported command ${cmd}`);
    }
  }

  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const json = (status, body) => {
        res.statusCode = status;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(body));
      };
      if (req.headers.authorization !== `Bearer ${token}`) return json(401, { error: "Unauthorized" });
      if (failing) return json(500, { error: "unavailable" });
      try {
        const args = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        commands.push(args[0]);
        return json(200, { result: run(args) });
      } catch (err) {
        return json(400, { error: String(err.message ?? err) });
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(port, () =>
      resolve({
        data,
        commands,
        keys: () => [...data.keys()].filter((k) => live(k)),
        setFailing(on) {
          failing = on;
        },
        close: () => new Promise((r) => server.close(r)),
      }),
    ),
  );
}
