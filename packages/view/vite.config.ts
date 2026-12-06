import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// In dev, Vite serves the page, and /api and every POST go to `sous serve --new-page` on 4318. A
// GET for a page stays with Vite. The server refuses a Host other than its own and any Origin, so
// the proxy sets the Host and removes the Origin.
const sous = "http://127.0.0.1:4318";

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
      "/": {
        target: sous,
        changeOrigin: true,
        bypass: (req) => (req.method === "POST" || /^\/api(\/|\?|$)/.test(req.url ?? "") ? undefined : req.url),
        configure: (proxy) => proxy.on("proxyReq", (proxyReq) => proxyReq.removeHeader("origin")),
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    include: ["test/**/*.test.{ts,tsx}"],
  },
});
