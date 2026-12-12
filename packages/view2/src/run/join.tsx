import { Menu } from "@base-ui/react/menu";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { joinAppsQuery, useOpenEntry } from "../api/run-queries.ts";
import { readStored, store } from "../storage.ts";
import { CheckIcon, ChevronIcon, CopyIcon, MemberIcon } from "../ui/icons.tsx";
import { focusQuiet } from "../ui/panel.ts";
import { TOASTS, useToast } from "../ui/toast.tsx";

// Join on a step panel, as the member card had it (decision 83): the split button "Join in <app>"
// and its "Open with" menu. A pick posts { entry, app } to /runs/<id>/open and becomes the last
// used app, which this browser keeps under sous.joinApp. Copy command copies
// `sous join <run> <entry>` and shows its toast. When the browser has no clipboard or refuses the
// write, the toast gives the command to type (view decision 57).

const LAST_APP = "sous.joinApp";

/**
 * Menu.Popup's initialFocus. Base UI 1.9 reads it (menu/popup/MenuPopup.mjs) but leaves it out of
 * the type. Without it a keyboard open focuses the first item with preventScroll false.
 */
const openFocus = (focus: () => boolean): object => ({ initialFocus: focus });

/** Join and its Open with menu for the entry `entry` of the run `run`. The menu stays inside `boundary`. */
export function JoinActions({ run, entry, boundary }: { run: string; entry: string; boundary: Element | null }) {
  const apps = useQuery(joinAppsQuery()).data?.apps ?? [];
  const [last, setLast] = useState(() => readStored(LAST_APP));
  const chosen = apps.find((app) => app.id === last) ?? apps[0];
  const arrow = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const opening = useOpenEntry(run);
  const command = `sous join ${run} ${entry}`;

  const joinIn = (app: string) => {
    store(LAST_APP, app);
    setLast(app);
    opening.mutate({ entry, app }, { onError: (error) => toast(error.message) });
  };
  const copy = () => {
    // A page served over plain http to another host has no navigator.clipboard.
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(command))
      .then(
        () => toast(TOASTS.command),
        () => toast(`Could not copy. The command is ${command}.`),
      );
  };

  return (
    <div className="split">
      <button type="button" className="btn ink main-b" disabled={!chosen || opening.isPending} onClick={() => chosen && joinIn(chosen.id)}>
        <MemberIcon state="joined" />
        Join in {chosen?.name ?? "an app"}
      </button>
      <Menu.Root modal={false}>
        <Menu.Trigger ref={arrow} className="btn ink arrow-b" aria-label="Open with" disabled={opening.isPending}>
          <ChevronIcon />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner
            className="join-at"
            side="bottom"
            align="end"
            sideOffset={6}
            collisionBoundary={boundary ?? "clipping-ancestors"}
            collisionPadding={8}
            collisionAvoidance={{ side: "flip" }}
          >
            {/* A keyboard open highlights the first item, and focus goes there; a pointer open focuses the menu. Neither scrolls. */}
            <Menu.Popup
              ref={popup}
              className="menu join-menu"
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
                        last used
                        <CheckIcon />
                      </span>
                    ) : null}
                  </Menu.Item>
                ))}
              </Menu.Group>
              <Menu.Separator render={<hr />} />
              <Menu.Item nativeButton render={<button type="button" />} label="Copy command" onClick={copy}>
                <span className="copy-ic">
                  <CopyIcon />
                </span>
                <span className="two">
                  <span>Copy command</span>
                  <span className="mono muted">{command}</span>
                </span>
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}
