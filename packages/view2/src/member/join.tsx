import { Menu } from "@base-ui/react/menu";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { getJson, postJson } from "../api/client.ts";
import type { AppId, Join, JoinApps, JoinRequest } from "../api/contract.ts";
import { homeQuery } from "../api/queries.ts";
import { readStored, store } from "../storage.ts";
import { Hint } from "../ui/hint.tsx";
import { CheckIcon, ChevronIcon, CopyIcon, MemberIcon } from "../ui/icons.tsx";
import { focusQuiet } from "../ui/panel.ts";
import { TOASTS, useToast } from "../ui/toast.tsx";

// E's joinActions: Message on a member's card, then the split button "Join in <app>" and its
// "Open with" menu. A pick posts
// JoinRequest to /runs/<Join.run>/join and becomes the last used app, which this browser keeps under
// sous.joinApp. Copy command copies `sous join <run> <member>`, closes the menu and shows its toast.
// When the browser has no clipboard or refuses the write, the toast gives the command to type.

const LAST_APP = "sous.joinApp";

/**
 * Menu.Popup's initialFocus. Base UI 1.9 reads it (menu/popup/MenuPopup.mjs) but leaves it out of
 * the type. Without it a keyboard open focuses the first item with preventScroll false.
 */
const openFocus = (focus: () => boolean): object => ({ initialFocus: focus });

/** GET /api/join-apps: the apps sous serve found on this machine. They do not change while it runs. */
const joinAppsQuery = () => ({ queryKey: ["join-apps"], queryFn: () => getJson<JoinApps>("/api/join-apps"), staleTime: Infinity });

/**
 * The Join actions of a member or a helper. `boundary` is the element the menu stays inside, the
 * canvas on a desktop. When `join.can` is false, Join is aria-disabled in a hint that shows
 * `join.why`, and the menu does not open. With `onMessage`, as on a member's card, Message comes
 * first, and a `joined` member has Message only, since E's "I left the session" is not built
 * (decision 15). Without it, as on a helper's card, there is no Message.
 */
export function JoinActions({ join, boundary, joined = false, onMessage }: { join: Join; boundary?: Element | null; joined?: boolean; onMessage?: () => void }) {
  const apps = useQuery(joinAppsQuery()).data?.apps ?? [];
  const [last, setLast] = useState(() => readStored(LAST_APP));
  const chosen = apps.find((app) => app.id === last) ?? apps[0];
  const [open, setOpen] = useState(false);
  const arrow = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const queries = useQueryClient();
  const joining = useMutation({
    mutationFn: (app: AppId) => postJson(`/runs/${encodeURIComponent(join.run)}/join`, { member: join.member, app } satisfies JoinRequest),
    // A join holds the member, so its run and the home page show it once they read again.
    onSettled: () => Promise.all([queries.invalidateQueries({ queryKey: ["run"] }), queries.invalidateQueries({ queryKey: homeQuery().queryKey })]),
  });

  const joinIn = (app: AppId) => {
    store(LAST_APP, app);
    setLast(app);
    joining.mutate(app, { onError: (error) => toast(error.message) });
  };
  const copy = () => {
    // A page served over plain http to another host has no navigator.clipboard.
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(join.command))
      .then(
        () => toast(TOASTS.command),
        () => toast(`Could not copy. The command is ${join.command}.`),
      );
  };

  const label = `Join in ${chosen?.name ?? "an app"}`;
  const main = join.can ? (
    <button type="button" className="btn ink main-b" disabled={!chosen || joining.isPending} onClick={() => chosen && joinIn(chosen.id)}>
      <MemberIcon state="joined" />
      {label}
    </button>
  ) : (
    <button type="button" className="btn ink main-b" aria-disabled="true">
      <MemberIcon state="joined" />
      {label}
    </button>
  );

  const messageButton = onMessage ? (
    <button type="button" className="btn" onClick={onMessage}>
      Message
    </button>
  ) : null;
  if (messageButton && joined) return messageButton;
  return (
    <>
      {messageButton}
      <div className="split">
        {join.can || !join.why ? main : <Hint text={join.why}>{main}</Hint>}
        <Menu.Root modal={false} open={open} onOpenChange={setOpen}>
          <Menu.Trigger ref={arrow} className="btn ink arrow-b" aria-label="Open with" disabled={!join.can || joining.isPending}>
            <ChevronIcon />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner
              side="bottom"
              align="end"
              sideOffset={6}
              collisionBoundary={boundary ?? "clipping-ancestors"}
              collisionPadding={8}
              collisionAvoidance={{ side: "flip" }}
              style={{ zIndex: 50 }}
            >
              {/* style.css places .menu inside .split. Here the positioner places it, at E's width. */}
              {/* A keyboard open highlights the first item, and focus goes there; a pointer open focuses the menu. Neither scrolls. */}
              <Menu.Popup
                ref={popup}
                className="menu"
                id="join-menu"
                style={{ position: "static", width: 264 }}
                {...openFocus(focusQuiet(() => popup.current?.querySelector<HTMLElement>('[role="menuitem"][tabindex="0"]') ?? popup.current))}
                finalFocus={focusQuiet(() => arrow.current)}
              >
                <Menu.Group>
                  <Menu.GroupLabel className="mh">Open with</Menu.GroupLabel>
                  {apps.map((app) => (
                    <Menu.Item key={app.id} nativeButton render={<button type="button" />} label={app.name} onClick={() => joinIn(app.id)}>
                      <MemberIcon state="joined" />
                      <span>{app.name}</span>
                      {app.id === chosen?.id ? (
                        <span className="r">
                          last used <CheckIcon />
                        </span>
                      ) : null}
                    </Menu.Item>
                  ))}
                </Menu.Group>
                <Menu.Separator render={<hr />} />
                <Menu.Item nativeButton render={<button type="button" />} label="Copy command" onClick={copy}>
                  <span style={{ display: "inline-flex", color: "var(--icon-muted)" }}>
                    <CopyIcon />
                  </span>
                  <span className="two">
                    <span>Copy command</span>
                    <span className="mono muted">{join.command}</span>
                  </span>
                </Menu.Item>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </>
  );
}
