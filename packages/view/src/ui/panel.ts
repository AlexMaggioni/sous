// The focus rule of every Base UI panel: no panel scrolls or moves the page (DESIGN.md section 5,
// Panels).

/**
 * A focus function for a Base UI panel's `initialFocus` or `finalFocus`. It focuses the target,
 * such as the panel's first control or the element that opened it, with no scroll, and returns
 * false so Base UI moves no focus of its own.
 */
export function focusQuiet(target: () => HTMLElement | null | undefined) {
  return () => {
    target()?.focus({ preventScroll: true });
    return false;
  };
}
