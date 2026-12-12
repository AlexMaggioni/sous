import { Select } from "@base-ui/react/select";
import { useRef, type CSSProperties, type ReactNode, type RefObject } from "react";
import { ChevronIcon } from "../ui/icons.tsx";
import { focusQuiet } from "../ui/panel.ts";

// Start's selects, a Base UI Select where E has a native <select>. style.css styles only the native
// one, so the trigger takes `.field select`'s look and the list E's `.menu` through style props.

/** One choice of a select. A null value is the choice of none, such as no agent. */
export interface Choice {
  value: string | null;
  label: string;
}

const field: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  width: "100%",
  minHeight: 36,
  border: "1px solid var(--border-strong)",
  borderRadius: "var(--r-control)",
  background: "var(--bg-raised)",
  padding: "7px 10px",
  textAlign: "left",
};

const list: CSSProperties = { position: "static", minWidth: "var(--anchor-width)", maxHeight: "min(320px, var(--available-height))", overflowY: "auto" };
const item: CSSProperties = { display: "flex", alignItems: "center", minHeight: 28, padding: "4px 8px", borderRadius: 5, cursor: "default", outline: "none" };

/**
 * A select of `choices` with `value` picked, named `label`. Without `trigger`, the label sits beside
 * it and the trigger shows the picked choice, as E's select does. With `trigger`, the trigger is E's
 * chip and shows that, such as "Add an agent". `triggerRef`, when given, holds the trigger, so the
 * form can focus it.
 */
export function StartSelect({
  label,
  trigger,
  triggerRef,
  value,
  choices,
  disabled,
  onChange,
}: {
  label: string;
  trigger?: ReactNode;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  value: string | null;
  choices: Choice[];
  disabled?: boolean;
  onChange: (value: string | null) => void;
}) {
  const own = useRef<HTMLButtonElement>(null);
  const button = triggerRef ?? own;
  return (
    <Select.Root<string | null> items={choices} value={value} onValueChange={onChange} disabled={disabled} modal={false}>
      {trigger === undefined ? <Select.Label render={<label />}>{label}</Select.Label> : null}
      {trigger === undefined ? (
        <Select.Trigger ref={button} style={field}>
          <Select.Value />
          <Select.Icon render={<span className="muted" />}>
            <ChevronIcon />
          </Select.Icon>
        </Select.Trigger>
      ) : (
        <Select.Trigger ref={button} className="chip" aria-label={label} style={{ color: "var(--text-muted)" }}>
          {trigger}
        </Select.Trigger>
      )}
      <Select.Portal>
        <Select.Positioner alignItemWithTrigger={false} side="bottom" align="start" sideOffset={4} style={{ zIndex: 50 }}>
          <Select.Popup className="menu" style={list} finalFocus={focusQuiet(() => button.current)}>
            {choices.map((choice) => (
              <Select.Item key={choice.value ?? ""} value={choice.value} style={item}>
                <Select.ItemText>{choice.label}</Select.ItemText>
              </Select.Item>
            ))}
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
