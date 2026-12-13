import { Select } from "@base-ui/react/select";
import { type CSSProperties, useRef } from "react";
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
 * A select of `choices` with `value` picked, named `label`. The label sits beside it and the
 * trigger shows the picked choice, as E's select does.
 */
export function StartSelect({ label, value, choices, onChange }: { label: string; value: string | null; choices: Choice[]; onChange: (value: string | null) => void }) {
  const button = useRef<HTMLButtonElement>(null);
  return (
    <Select.Root<string | null> items={choices} value={value} onValueChange={onChange} modal={false}>
      <Select.Label render={<label />}>{label}</Select.Label>
      <Select.Trigger ref={button} style={field}>
        <Select.Value />
        <Select.Icon render={<span className="muted" />}>
          <ChevronIcon />
        </Select.Icon>
      </Select.Trigger>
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
