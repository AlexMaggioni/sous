import { Drawer } from "@base-ui/react/drawer";
import { Outlet, rootRouteId, useRouter, useRouterState, type AnyRouteMatch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useMedia } from "../ui/use-media.ts";
import { rememberPage } from "./prefs.ts";
import { Sidebar } from "./sidebar.tsx";
import { Topbar } from "./topbar.tsx";

// E's app layout. Above 760 wide the sidebar is a column beside the main area. At 760 or less it is
// a Drawer from the left, which the topbar's menu button opens and any navigation closes.

const PHONE = "(max-width: 760px)";

/** A focus function for a Base UI panel: it focuses the target with no scroll, and tells Base UI to move no focus. */
function quietly(target: () => HTMLElement | null | undefined) {
  return () => {
    target()?.focus({ preventScroll: true });
    return false;
  };
}

/** Whether the matches show the not-found page: no route but the root matched, or a route said not found. */
function notFound(matches: AnyRouteMatch[]): boolean {
  return matches.at(-1)?.routeId === rootRouteId || matches.some((match) => match.status === "notFound");
}

export function Shell() {
  const phone = useMedia(PHONE);
  const [open, setOpen] = useState(false);
  const href = useRouterState({ select: (state) => state.location.href });
  // The page the router shows, once it has loaded it, unless that is the not-found page. While a
  // navigation loads, the location and the matches may each belong to a different page.
  const shown = useRouterState({ select: (state) => (state.status === "idle" && !notFound(state.matches) ? state.location.href : undefined) });
  const app = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const router = useRouter();

  // The router loads only on its first mount. When it mounts again after its history moved, as
  // when a test opens a second page, the shell loads the place the history is at.
  useEffect(() => {
    if (router.history.location.href !== router.state.location.href) void router.load();
  }, [router]);

  // A navigation closes the drawer.
  useEffect(() => {
    setOpen(false);
  }, [href]);

  // A page the router shows becomes its mode's last one. A not-found path never does, so the Run
  // and Build switch never opens it again.
  useEffect(() => {
    if (shown !== undefined) rememberPage(shown);
  }, [shown]);

  const drawer = phone && open;
  return (
    <div className={drawer ? "app drawer" : "app"} id="app" ref={app}>
      <Topbar onMenu={phone ? () => setOpen(true) : undefined} menuRef={menu} />
      {phone ? (
        <Drawer.Root open={drawer} onOpenChange={setOpen} swipeDirection="left">
          <Drawer.Portal container={app}>
            <Drawer.Backdrop className="scrim" />
            <Drawer.Viewport>
              <Drawer.Popup
                ref={popup}
                className="side"
                id="side"
                aria-label="Sidebar"
                initialFocus={quietly(() => popup.current?.querySelector<HTMLElement>("a, button"))}
                finalFocus={quietly(() => menu.current)}
              >
                <Sidebar />
              </Drawer.Popup>
            </Drawer.Viewport>
          </Drawer.Portal>
        </Drawer.Root>
      ) : (
        <aside className="side" id="side">
          <Sidebar />
        </aside>
      )}
      <main className="main" id="main">
        <Outlet />
      </main>
    </div>
  );
}
