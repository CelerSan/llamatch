import { existsSync, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { artifactFrameHeadersPlugin } from "./artifactFrameHeaders.ts";
import { closeBackendRequestWhenBrowserLeaves } from "./devProxy.ts";
import { localhostRedirectPlugin } from "./devRedirect.ts";

const backendUrl = process.env.LLAMATCH_BACKEND_URL ?? "http://localhost:8100";
// 0.0.0.0 = reachable from the local network; 127.0.0.1 = this machine only.
const devHost = process.env.LLAMATCH_DEV_HOST ?? "0.0.0.0";
// Certificates created by `make certs` (scripts/certs.sh), mounted on /certs in the container.
const certDir = process.env.LLAMATCH_CERT_DIR ?? "/certs";

function httpsOptions() {
  const key = join(certDir, "server.key");
  const cert = join(certDir, "server.crt");
  if (!existsSync(key) || !existsSync(cert)) return undefined;
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

// Host names accepted by the dev server (IP addresses and localhost are always accepted).
const machine = hostname();
const extraHosts = (process.env.LLAMATCH_ALLOWED_HOSTS ?? "")
  .split(",")
  .map((h) => h.trim())
  .filter(Boolean);

// Keep the browser's Host header (changeOrigin: false): the backend compares it with the
// Origin header to refuse requests coming from other sites (CSRF protection).
// xfwd: send the browser's real address (X-Forwarded-For) so the backend can limit login
// attempts per device instead of treating every client as 127.0.0.1.
const toBackend = {
  target: backendUrl,
  changeOrigin: false,
  xfwd: true,
  configure: closeBackendRequestWhenBrowserLeaves,
};

export default defineConfig({
  plugins: [react(), tailwindcss(), localhostRedirectPlugin(), artifactFrameHeadersPlugin()],
  server: {
    host: devHost,
    port: 5173,
    strictPort: true,
    https: httpsOptions(),
    allowedHosts: [machine, `${machine}.local`, ...extraHosts],
    // The language files (step 33e) live beside the frontend, in ../locales.
    fs: { allow: [".", "../locales"] },
    proxy: {
      "/api": toBackend,
      // API documentation, reachable from the network through the same HTTPS address.
      "/docs": toBackend,
      "/openapi.json": toBackend,
    },
  },
  build: {
    // The artifacts' libraries (src/artifacts/libraries.ts) are files read with fetch():
    // never written as data: addresses, which the application's policy does not let it fetch.
    assetsInlineLimit: (file) => (file.includes("/node_modules/") ? false : undefined),
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/**/*.test.{ts,tsx}"],
    // Styles are left out of the tests, but not those read as text (src/export).
    css: { include: [/\.css\?raw$/] },
    // Long interface scenarios run beside the backend tests (make test): 5 s was too short
    // under that load (a timeout, not a failed check).
    testTimeout: 15000,
  },
});
