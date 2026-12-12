import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// In dev, Vite serves the page, and the calls under /api/v1 go to the new engine's server on 4319.
// The server refuses a Host other than its own and any Origin, so the proxy sets the Host and
// removes the Origin. The page Vite serves has no <meta name="sous-token">, so the proxy adds the
// token of the server's server.json, in SOUS_HOME or else ~/.sous2, the new engine's home until
// the switch. The proxy adds the token to every call that reaches it, from any page or program
// that can reach Vite's port, so it is for local development only.
const sous = "http://127.0.0.1:4319";

/** The running server's token, read at each call, or "" when no server runs. */
function serverToken(): string {
  try {
    const home = process.env.SOUS_HOME ?? join(homedir(), ".sous2");
    return (JSON.parse(readFileSync(join(home, "server.json"), "utf8")) as { token?: string }).token ?? "";
  } catch {
    return "";
  }
}

export default defineConfig({
  plugins: [react()],
  // sous serve sends the page at /, /runs/<id> and the rest, so assets load from the root.
  base: "/",
  build: {
    outDir: "dist",
    target: "es2022",
    // No font becomes a data: URL, and no inline script lands in index.html. The CSP allows neither.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
  },
  server: {
    proxy: {
      "/api/v1": {
        target: sous,
        changeOrigin: true,
        configure: (proxy) =>
          proxy.on("proxyReq", (proxyReq) => {
            proxyReq.removeHeader("origin");
            proxyReq.setHeader("authorization", `Bearer ${serverToken()}`);
          }),
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    include: ["test/**/*.test.{ts,tsx}"],
  },
});
