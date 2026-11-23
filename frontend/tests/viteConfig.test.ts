import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { closeBackendRequestWhenBrowserLeaves } from "../devProxy.ts";
import config from "../vite.config.ts";

describe("vite dev server", () => {
  it("keeps the browser's Host header so the backend's Origin check accepts the app", () => {
    for (const path of ["/api", "/docs", "/openapi.json"]) {
      expect(config.server?.proxy?.[path]).toMatchObject({
        target: "http://localhost:8100",
        changeOrigin: false,
        xfwd: true,
        configure: closeBackendRequestWhenBrowserLeaves,
      });
    }
  });

  it("listens on the local network by default", () => {
    expect(config.server?.host).toBe("0.0.0.0");
  });
});

describe("dev proxy and interrupted answers", () => {
  function proxiedRequest(responseEnded: boolean) {
    const proxy = new EventEmitter();
    closeBackendRequestWhenBrowserLeaves(proxy as never);
    const backendRequest = { destroy: vi.fn() };
    const browserResponse = Object.assign(new EventEmitter(), { writableEnded: responseEnded });
    proxy.emit("proxyReq", backendRequest, {}, browserResponse);
    browserResponse.emit("close");
    return backendRequest;
  }

  it("closes the backend request when the browser leaves before the end", () => {
    expect(proxiedRequest(false).destroy).toHaveBeenCalledOnce();
  });

  it("leaves finished responses alone", () => {
    expect(proxiedRequest(true).destroy).not.toHaveBeenCalled();
  });
});
