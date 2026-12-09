import type { Plugin } from "vite";
import { FRAME_HEADERS, FRAME_URL } from "./src/artifacts/frameCsp.ts";

/** Vite dev-server plugin: the artifact frame page gets the headers the production server
 * gives it (llamatch/frontend.py), so that artifacts behave the same in development. */
export function artifactFrameHeadersPlugin(): Plugin {
  return {
    name: "llamatch-artifact-frame-headers",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if ((req.url ?? "").split("?")[0] === FRAME_URL) {
          for (const [name, value] of Object.entries(FRAME_HEADERS)) res.setHeader(name, value);
        }
        next();
      });
    },
  };
}
