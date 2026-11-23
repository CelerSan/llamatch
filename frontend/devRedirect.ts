import type { Plugin } from "vite";

/** Loopback addresses that are also reachable as "localhost". */
const LOOPBACK_HOST = /^(127\.0\.0\.1|\[::1\])(:\d+)?$/;

/**
 * Browsers keep cookies per host name: being logged in on https://localhost:5173 does not
 * log you in on https://127.0.0.1:5173. This returns the "localhost" address to redirect to
 * for a loopback host, or null for any other host (local network addresses are untouched).
 */
export function localhostRedirect(host: string | undefined, url: string, scheme: string) {
  if (!host) return null;
  const match = LOOPBACK_HOST.exec(host);
  if (!match) return null;
  return `${scheme}://localhost${match[2] ?? ""}${url}`;
}

/** Host name typed in the address bar: `Host` in HTTP/1.1, `:authority` in HTTP/2
 * (used by the HTTPS dev server). */
export function hostOf(headers: Record<string, string | string[] | undefined>) {
  const value = headers.host ?? headers[":authority"];
  return Array.isArray(value) ? value[0] : value;
}

/** Vite dev-server plugin: redirects 127.0.0.1 / [::1] to localhost. */
export function localhostRedirectPlugin(): Plugin {
  return {
    name: "llamatch-localhost-redirect",
    configureServer(server) {
      const scheme = server.config.server.https ? "https" : "http";
      server.middlewares.use((req, res, next) => {
        const target = localhostRedirect(hostOf(req.headers), req.url ?? "/", scheme);
        if (!target) return next();
        // 307: temporary (not cached by the browser) and keeps the request method.
        res.statusCode = 307;
        res.setHeader("Location", target);
        res.end();
      });
    },
  };
}
