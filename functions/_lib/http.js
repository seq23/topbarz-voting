export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

// Every error has the same shape: { error: "<machine_code>", message: "<plain words>" }.
export function fail(status, error, message, extra = {}) {
  return json({ error, message, ...extra }, status);
}

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

// Wraps a route: { GET: fn, POST: fn }. Anything else is 405; a thrown HttpError becomes its
// response; anything unexpected is a 500 that says so (never an empty 200).
export function route(handlers) {
  return async (context) => {
    const method = context.request.method === "HEAD" && handlers.GET ? "GET" : context.request.method;
    const handler = handlers[method];
    if (!handler) return json({ error: "method_not_allowed", message: `Use ${Object.keys(handlers).join(" or ")}.` }, 405, { allow: Object.keys(handlers).join(", ") });
    try {
      return await handler(context);
    } catch (err) {
      if (err instanceof HttpError) return fail(err.status, err.code, err.message, err.extra);
      console.error("unhandled", err?.stack ?? String(err));
      return fail(500, "server_error", "Something went wrong on our side. Try again.");
    }
  };
}

export async function readJson(request, maxBytes = 8 * 1024) {
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, "too_large", "That request is too large.");
  try {
    const body = JSON.parse(text);
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {}
  throw new HttpError(400, "bad_json", "Send a JSON object.");
}

export function clientIp(request) {
  return request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// The unit one connection is counted as. An IPv4 address is itself (unchanged, so every IPv4 count
// and stored hash stays what it was). An IPv6 address is its /64: one home or phone line is handed
// a whole /64 and can rotate through 2^64 addresses in it, so counting each address alone would
// let one person guess codes without limit. An IPv4-mapped IPv6 address (::ffff:a.b.c.d) is the
// IPv4 address. Anything that does not parse is counted as itself, lower-cased.
export function ipBucket(ip) {
  const raw = String(ip ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (!raw.includes(":")) return raw;
  const groups = expandIpv6(raw);
  if (!groups) return raw;
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    return `${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`;
  }
  return `${groups.slice(0, 4).map((g) => g.toString(16)).join(":")}::/64`;
}

// "2001:db8::1" → the 8 groups as numbers, or null when it is not an IPv6 address.
function expandIpv6(text) {
  let s = text;
  const dotted = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (dotted) {
    const b = dotted.slice(2).map(Number);
    if (b.some((n) => n > 255)) return null;
    s = `${dotted[1]}${((b[0] << 8) | b[1]).toString(16)}:${((b[2] << 8) | b[3]).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const part = (h) => (h === "" ? [] : h.split(":"));
  const head = part(halves[0]);
  const tail = halves.length === 2 ? part(halves[1]) : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if ((halves.length === 2 && fill < 1) || (halves.length === 1 && head.length !== 8)) return null;
  const all = [...head, ...Array(fill).fill("0"), ...tail];
  if (all.length !== 8 || !all.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return all.map((g) => parseInt(g, 16));
}

// IPs are never stored raw: a salted hash of the connection's bucket (above), enough to count and
// to spot a cluster.
export async function ipHash(request, env) {
  return (await sha256Hex(`${env?.VOTER_TOKEN_SECRET ?? "no-secret"}|${ipBucket(clientIp(request))}`)).slice(0, 24);
}
