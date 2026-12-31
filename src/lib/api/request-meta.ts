// Caller metadata the edge endpoints persist, trimmed and bounded once here.

export const asString = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');

export type RequestMeta = { ip: string; userAgent: string; country: string };

export function requestMeta(request: Request, maxUserAgentLength: number): RequestMeta {
  const header = (name: string, max: number) => asString(request.headers.get(name), max);
  return {
    ip: header('CF-Connecting-IP', 64),
    userAgent: header('User-Agent', maxUserAgentLength),
    country: header('CF-IPCountry', 2),
  };
}

// A source page URL on this origin, without query or fragment. The submitted value and
// the Referer are both client input, so anything off-origin is no source.
export function ownPageUrl(origin: string, ...candidates: (string | null | undefined)[]): string | null {
  for (const candidate of candidates) {
    const url = candidate ? URL.parse(candidate) : null;
    if (url?.origin === origin) return `${origin}${url.pathname}`;
  }
  return null;
}
