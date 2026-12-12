import { Tooltip } from "@base-ui/react/tooltip";
import type { CSSProperties, ReactElement } from "react";

// A hint on hover and on focus, a Base UI Tooltip (decision 28). It takes no focus, so it moves
// nothing on the page. It takes its look from the tokens, and style.css's .tip fades it in.

const popup: CSSProperties = {
  zIndex: 60,
  maxWidth: 280,
  padding: "5px 8px",
  borderRadius: "var(--r-control)",
  background: "var(--bg-raised)",
  border: "1px solid var(--border-strong)",
  boxShadow: "0 4px 14px var(--shadow-menu)",
  color: "var(--text)",
  fontSize: 12,
  lineHeight: 1.4,
};

/**
 * E's look of a disabled .btn (style.css's `.btn:disabled` and `button:disabled`): half opacity, the
 * plain cursor, and the same background on hover. Edit and New agent are aria-disabled in a Hint
 * (decision 28), so they take focus and show their hint, and those rules do not match them.
 */
export const DISABLED_BTN: CSSProperties = { opacity: 0.5, cursor: "default", background: "var(--bg-hover)" };

/** Shows `text` beside `children`, the element that triggers it, such as a button. */
export function Hint({ text, children }: { text: string; children: ReactElement }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner side="top" sideOffset={6}>
          <Tooltip.Popup className="tip" style={popup}>{text}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
