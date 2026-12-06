import { Drawer } from "@base-ui/react/drawer";
import { Outlet, rootRouteId, useRouter, useRouterState, type AnyRouteMatch } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { SidebarIcon } from "../ui/icons.tsx";
import { ariaShortcut, isShortcut, shortcutLabel } from "../ui/keys.ts";
import { focusQuiet } from "../ui/panel.ts";
import { PHONE, useMedia } from "../ui/use-media.ts";
import { keepSideHidden, readSideHidden, rememberPage } from "./prefs.ts";
import { SearchPalette, usePrefetchSearch } from "./search.tsx";
import { Sidebar } from "./sidebar.tsx";
import { Topbar } from "./topbar.tsx";

// E's app layout. Above 760 wide the sidebar is a column beside the main area. At 760 or less it is
// a Drawer from the left, which the topbar's menu button opens and any navigation closes.
//
// Above 760 wide the person can hide the sidebar: its Hide button, the main area's Show button and
// Cmd+B on a Mac (Ctrl+B elsewhere) do it, and this browser keeps the choice. .app's data-side says
// hidden or shown, so the CSS lays out both from that one attribute. The hidden sidebar is inert.
// Cmd+K (Ctrl+K) opens and closes the search palette from anywhere, on a phone too.

/** Whether the matches show the not-found page: no route but the root matched, or a route said not found. */
function notFound(matches: AnyRouteMatch[]): boolean {
  return matches.at(-1)?.routeId === rootRouteId || matches.some((match) => match.status === "notFound");
}

/** What makes a page another one: its path, but each route of a run is its run's one page. */
function pageOf(matches: AnyRouteMatch[]): string | undefined {
  const match = matches.at(-1);
  if (!match) return undefined;
  const { id } = match.params as { id?: string };
  return match.routeId.startsWith("/runs/") && id ? `run ${id}` : match.pathname;
}

/** A CSS time in milliseconds: 180ms or .18s, as the build may write either. NaN for anything else. */
function ms(time: string): number {
  const value = Number.parseFloat(time);
  return /ms\s*$/.test(time) ? value : /s\s*$/.test(time) ? value * 1000 : Number.NaN;
}

/**
 * The page that comes in fades in and rises 4 px, on --dur-page and --ease-out of tokens.css. With
 * reduced motion it only fades. The Show button keeps still. A browser with no Web Animations, or
 * no tokens, shows the page still.
 */
function enter(main: HTMLElement | null) {
  if (!main) return;
  const tokens = getComputedStyle(document.documentElement);
  const duration = ms(tokens.getPropertyValue("--dur-page"));
  const easing = tokens.getPropertyValue("--ease-out").trim();
  if (!duration || !easing) return;
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const frames = still ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }];
  for (const child of main.children) {
    if (child instanceof HTMLElement && !child.classList.contains("show-side") && typeof child.animate === "function") child.animate(frames, { duration, easing });
  }
}

/** Whether the focus is inside `element`. */
const holdsFocus = (element: Element | null) => !!element && element.contains(document.activeElement);

export function Shell() {
  const phone = useMedia(PHONE);
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(readSideHidden);
  const [searching, setSearching] = useState(false);
  const href = useRouterState({ select: (state) => state.location.href });
  // The page the router shows, once it has loaded it, unless that is the not-found page. While a
  // navigation loads, the location and the matches may each belong to a different page.
  const shown = useRouterState({ select: (state) => (state.status === "idle" && !notFound(state.matches) ? state.location.href : undefined) });
  // The page the router renders, which changes once the next page has loaded.
  const page = useRouterState({ select: (state) => pageOf(state.matches) });
  const app = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);
  const lastPage = useRef(page);
  const menu = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const side = useRef<HTMLElement>(null);
  const hideButton = useRef<HTMLButtonElement>(null);
  const showButton = useRef<HTMLButtonElement>(null);
  // The button that takes the focus once the sidebar has hidden or shown, if any.
  const focusNext = useRef<"hide" | "show" | undefined>(undefined);
  // The element that had the focus when the palette opened, which gets it back on close.
  const opener = useRef<Element | null>(null);
  const router = useRouter();

  // The router loads only on its first mount. When it mounts again after its history moved, as
  // when a test opens a second page, the shell loads the place the history is at.
  useEffect(() => {
    if (router.history.location.href !== router.state.location.href) void router.load();
  }, [router]);

  // Another page comes in with a short fade (enter). The first page shows still.
  useLayoutEffect(() => {
    if (page === lastPage.current) return;
    const first = lastPage.current === undefined;
    lastPage.current = page;
    if (!first) enter(main.current);
  }, [page]);

  // A navigation closes the drawer.
  useEffect(() => {
    setOpen(false);
  }, [href]);

  // A page the router shows becomes its mode's last one. A not-found path never does, so the Run
  // and Build switch never opens it again.
  useEffect(() => {
    if (shown !== undefined) rememberPage(shown);
  }, [shown]);

  // Once the first page shows, the palette's lists are read while the browser is idle.
  usePrefetchSearch(shown !== undefined);

  // A phone keeps its drawer, whatever the kept choice says.
  const hiding = !phone && hidden;

  /**
   * Hides or shows the sidebar and keeps the choice. Hiding while the focus is in the sidebar moves
   * it to Show. Showing with Show, or while Show has the focus, moves it to Hide.
   */
  const sideTo = (hide: boolean) => {
    focusNext.current = hide ? (holdsFocus(side.current) ? "show" : undefined) : holdsFocus(showButton.current) ? "hide" : undefined;
    setHidden(hide);
    keepSideHidden(hide);
  };

  useLayoutEffect(() => {
    const next = focusNext.current === "show" ? showButton.current : focusNext.current === "hide" ? hideButton.current : null;
    focusNext.current = undefined;
    next?.focus({ preventScroll: true });
  }, [hiding]);

  const openSearch = () => {
    opener.current = document.activeElement;
    setOpen(false);
    setSearching(true);
  };

  // The shortcuts work from anywhere, a field too, so the window hears them before the page does.
  // While a popup that takes the keys is open, such as the box's @ list, which says so with
  // data-takes-keys, a shortcut does nothing, but its default is still prevented, so Ctrl+K never
  // moves the focus to the browser's address bar. isShortcut leaves alone a key an input method
  // composes.
  const keys = useRef({ phone, hiding, searching, sideTo, openSearch });
  keys.current = { phone, hiding, searching, sideTo, openSearch };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const now = keys.current;
      const side = isShortcut(event, "b") && !now.phone;
      if (!side && !isShortcut(event, "k")) return;
      event.preventDefault();
      if (document.querySelector("[data-takes-keys]")) return;
      if (side) now.sideTo(!now.hiding);
      else if (now.searching) setSearching(false);
      else now.openSearch();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // The palette gives the focus back to its opener, else on a phone to the menu button, as the
  // drawer it may have opened from is gone.
  const returnFocus = () => {
    const back = opener.current;
    opener.current = null;
    if (back instanceof HTMLElement && back.isConnected && back !== document.body) return back;
    return phone ? menu.current : null;
  };

  const drawer = phone && open;
  return (
    <div className={drawer ? "app drawer" : "app"} id="app" ref={app} data-side={phone ? undefined : hiding ? "hidden" : "shown"}>
      <Topbar onMenu={phone ? () => setOpen(true) : undefined} menuRef={menu} onSearch={phone ? openSearch : undefined} />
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
                initialFocus={focusQuiet(() => popup.current?.querySelector<HTMLElement>("a, button"))}
                // When the drawer closes for the palette, the palette takes the focus.
                finalFocus={focusQuiet(() => (keys.current.searching ? null : menu.current))}
              >
                <Sidebar onSearch={openSearch} />
              </Drawer.Popup>
            </Drawer.Viewport>
          </Drawer.Portal>
        </Drawer.Root>
      ) : (
        <aside className="side" id="side" aria-label="Sidebar" ref={side} inert={hiding}>
          <Sidebar onSearch={openSearch} onHide={() => sideTo(true)} hideRef={hideButton} />
        </aside>
      )}
      <main className="main" id="main" ref={main}>
        {hiding ? (
          <button
            type="button"
            className="icon-btn show-side"
            aria-label="Show the sidebar"
            aria-keyshortcuts={ariaShortcut("B")}
            title={`Show the sidebar (${shortcutLabel("B")})`}
            onClick={() => sideTo(false)}
            ref={showButton}
          >
            <SidebarIcon />
          </button>
        ) : null}
        <Outlet />
      </main>
      <SearchPalette open={searching} onOpenChange={setSearching} returnFocus={returnFocus} />
    </div>
  );
}
