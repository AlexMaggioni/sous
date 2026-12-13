import { Toast } from "@base-ui/react/toast";
import { useCallback, type CSSProperties, type ReactNode } from "react";

// The page's toasts, a Base UI Toast. E has none, so they take their look from the tokens through
// style props, which the CSP allows. style.css's .toast rises in and fades out. A toast goes after
// 4 seconds, but a toast of notes, the lines sous adds to a reply, stays until Dismiss.

/** The toasts of decision 30, word for word. The fourth is a refused POST's err. */
export const TOASTS = {
  command: "Command copied",
  branch: "Branch name copied",
  path: "Path copied",
  everyone: "Sent to everyone",
} as const;

const viewport: CSSProperties = {
  position: "fixed",
  zIndex: 60,
  left: "50%",
  bottom: 24,
  transform: "translateX(-50%)",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: 8,
  width: "max-content",
  maxWidth: "calc(100vw - 32px)",
  outline: "none",
};

const toast: CSSProperties = {
  padding: "8px 14px",
  borderRadius: "var(--r-control)",
  background: "var(--ink)",
  color: "var(--on-ink)",
  boxShadow: "0 8px 28px var(--shadow-pop)",
  fontSize: 13,
  lineHeight: 1.4,
};

/** The data of a toast of notes: the lines sous added to a reply, such as a teardown that failed. */
interface Notes {
  notes: readonly string[];
}

function List() {
  const { toasts, close } = Toast.useToastManager<Notes>();
  return toasts.map((item) => (
    <Toast.Root key={item.id} toast={item} className="toast" style={toast}>
      <Toast.Title render={<p />}>{item.title}</Toast.Title>
      {item.data ? (
        <>
          {/* A note can carry a script's output, so a long one scrolls, and the focus can reach it. */}
          <Toast.Description render={<div />} className="toast-notes" tabIndex={0}>
            {item.data.notes.map((note, at) => (
              <p key={at}>{note}</p>
            ))}
          </Toast.Description>
          {/* A plain button, as Base UI's Close hides itself from a screen reader until the toasts get the focus or the pointer. */}
          <button type="button" className="btn sm toast-close" onClick={() => close(item.id)}>
            Dismiss
          </button>
        </>
      ) : null}
    </Toast.Root>
  ));
}

/** The toast provider of the page, with the list of toasts at the bottom of the window. */
export function Toasts({ children }: { children: ReactNode }) {
  return (
    <Toast.Provider timeout={4000}>
      {children}
      <Toast.Portal>
        <Toast.Viewport style={viewport}>
          <List />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}

/** A function that shows `text` in a toast, such as TOASTS.branch or a refused POST's err. */
export function useToast(): (text: string) => void {
  const { add } = Toast.useToastManager();
  return useCallback((text: string) => void add({ title: text }), [add]);
}

/**
 * A function that shows `notes`, the lines sous adds to a reply (decision 104), under `title`, in a
 * toast that stays until the person dismisses it. With no notes it shows nothing.
 */
export function useNotesToast(): (title: string, notes: readonly string[]) => void {
  const { add } = Toast.useToastManager<Notes>();
  return useCallback(
    (title: string, notes: readonly string[]) => {
      if (notes.length) add({ title, timeout: 0, data: { notes } });
    },
    [add],
  );
}
