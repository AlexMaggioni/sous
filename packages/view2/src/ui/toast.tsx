import { Toast } from "@base-ui/react/toast";
import { useCallback, type CSSProperties, type ReactNode } from "react";

// The page's toasts, a Base UI Toast. E has none, so they take their look from the tokens through
// style props, which the CSP allows. style.css's .toast rises in and fades out.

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

function List() {
  const { toasts } = Toast.useToastManager();
  return toasts.map((item) => (
    <Toast.Root key={item.id} toast={item} className="toast" style={toast}>
      <Toast.Title render={<p />}>{item.title}</Toast.Title>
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
