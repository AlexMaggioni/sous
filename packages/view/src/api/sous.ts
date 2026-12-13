import { createClient } from "@sous-run/sdk";

// The page's client of the sous API under /api/v1 (design 9.3): the SDK's own, on the server that
// sent the page. Every query of the page goes through it.

/** The token the server put in the page, in `<meta name="sous-token">` (design 9.2). */
const pageToken = (): string => document.querySelector('meta[name="sous-token"]')?.getAttribute("content") ?? "";

/** The client. It reads the token from the page at each call, and calls the server at the page's own address. */
export const sous = createClient({
  url: "",
  get token() {
    return pageToken();
  },
});
