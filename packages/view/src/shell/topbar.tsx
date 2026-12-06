import { useQuery } from "@tanstack/react-query";
import { Link, useMatches, useParams } from "@tanstack/react-router";
import type { Ref } from "react";
import { homeQuery } from "../api/queries.ts";
import type { RunRow } from "../api/contract.ts";
import { MenuIcon, SearchIcon, WaitingIcon } from "../ui/icons.tsx";
import { ariaShortcut } from "../ui/keys.ts";

// E's topbar, shown at 760 wide or less: the menu button, the where label, the needs count and
// the search button.

const PAGES: Record<string, string> = {
  "/": "Home",
  "/start": "Start a run",
  "/workflows": "Workflows",
  "/agents": "Agents",
  "/skills": "Skills",
  "/mcp": "MCP servers",
};

/** E's whereLabel: the page's name, the run's title, or the name a Build page shows. */
function whereLabel(routeId: string | undefined, params: { id?: string; name?: string }, runs: RunRow[] = []): string {
  if (routeId?.startsWith("/runs/")) return runs.find((run) => run.id === params.id)?.title ?? "Run";
  return (routeId && PAGES[routeId]) ?? params.name ?? "sous";
}

/**
 * The topbar. With onMenu it shows E's "Open the sidebar" button, which menuRef points at. With
 * onSearch it shows a Search button after the where label, which opens the search palette.
 */
export function Topbar({ onMenu, menuRef, onSearch }: { onMenu?: () => void; menuRef?: Ref<HTMLButtonElement>; onSearch?: () => void }) {
  const home = useQuery(homeQuery()).data;
  const routeId = useMatches({ select: (matches) => matches.at(-1)?.routeId });
  const params = useParams({ strict: false });
  const needs = home?.runs.filter((run) => run.needsYou).length ?? 0;
  return (
    <header className="topbar" id="topbar">
      {onMenu ? (
        <button type="button" className="icon-btn" aria-label="Open the sidebar" onClick={onMenu} ref={menuRef}>
          <MenuIcon />
        </button>
      ) : null}
      <span className="where">{whereLabel(routeId, params, home?.runs)}</span>
      {needs ? (
        <Link className="needs-n" to="/" title={`${needs} runs need you`}>
          <WaitingIcon />
          {needs}
        </Link>
      ) : null}
      {onSearch ? (
        <button type="button" className="icon-btn search-btn" aria-label="Search" aria-keyshortcuts={ariaShortcut("K")} onClick={onSearch}>
          <SearchIcon className="ico16" />
        </button>
      ) : null}
    </header>
  );
}
