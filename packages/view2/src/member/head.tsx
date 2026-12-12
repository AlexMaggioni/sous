import type { ReactNode } from "react";
import { XIcon } from "../ui/icons.tsx";

// E's pop-head: the avatar, the name as the card's title, an optional state line, and Close.

/** The head of a card. `titleId` names the card for a screen reader. */
export function CardHead({ avatar, name, titleId, status, onClose }: { avatar: ReactNode; name: string; titleId: string; status?: ReactNode; onClose: () => void }) {
  return (
    <div className="pop-head">
      {avatar}
      <h3 id={titleId}>{name}</h3>
      {status === undefined ? null : <span className="st">{status}</span>}
      <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
        <XIcon />
      </button>
    </div>
  );
}
