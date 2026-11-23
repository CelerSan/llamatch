import type { ProxyOptions } from "vite";

type ProxyServer = Parameters<NonNullable<ProxyOptions["configure"]>>[0];

/**
 * When the browser goes away before the end of a response (stop button, tab closed), close
 * the request to the backend too. Otherwise the dev proxy keeps it open, and a streamed
 * answer goes on being generated (and is never marked "interrupted").
 */
export function closeBackendRequestWhenBrowserLeaves(proxy: ProxyServer) {
  proxy.on("proxyReq", (proxyReq, _req, res) => {
    res.on("close", () => {
      if (!res.writableEnded) proxyReq.destroy();
    });
  });
}
