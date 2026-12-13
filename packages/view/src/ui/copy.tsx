import { CopyIcon } from "./icons.tsx";
import { useToast } from "./toast.tsx";

// E's copy button, an icon button of 22 by 22. A copy that lands shows its toast (decision 30).

/**
 * Copies `text` and shows the toast `done`, such as TOASTS.branch. `label` names what it copies,
 * such as "Copy the branch name". When the browser blocks the copy, nothing shows, and the text
 * stays on the page to select.
 */
export function CopyButton({ text, label, done }: { text: string; label: string; done: string }) {
  const toast = useToast();
  return (
    <button
      type="button"
      className="icon-btn"
      style={{ width: 22, height: 22 }}
      title={label}
      aria-label={label}
      onClick={() => {
        // A page served over plain http to another host has no navigator.clipboard.
        Promise.resolve()
          .then(() => navigator.clipboard.writeText(text))
          .then(
            () => toast(done),
            () => undefined,
          );
      }}
    >
      <CopyIcon />
    </button>
  );
}
