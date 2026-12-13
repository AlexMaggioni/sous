// The page's shortcuts take Cmd on macOS and Ctrl elsewhere, as Cmd+B and Ctrl+B hide the sidebar.

/** Whether the browser runs on macOS, or on an iPhone or iPad, by navigator.platform. */
function isMac(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform ?? "");
}

/**
 * Whether `event` is the shortcut of `letter`: the letter with Cmd on macOS, or with Ctrl elsewhere,
 * and no other modifier. The letter's case does not matter, so Caps Lock changes nothing. A key that
 * types a Latin letter goes by that letter, so Dvorak's B key is B wherever it sits. A key that types
 * no Latin letter, as on a Russian layout, goes by its place, so the key where QWERTY has B is B. A
 * keydown while an input method composes a character is never a shortcut.
 */
export function isShortcut(event: KeyboardEvent, letter: string): boolean {
  if (event.isComposing) return false;
  const mac = isMac();
  const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const key = event.key.toLowerCase();
  const typed = /^[a-z]$/.test(key) ? key : /^Key[A-Z]$/.test(event.code ?? "") ? event.code.slice(3).toLowerCase() : key;
  return mod && !event.altKey && !event.shiftKey && typed === letter.toLowerCase();
}

/** The words of the shortcut of `letter`, as a title or a hint shows them: "⌘B" on macOS, "Ctrl+B" elsewhere. */
export function shortcutLabel(letter: string): string {
  return isMac() ? `⌘${letter.toUpperCase()}` : `Ctrl+${letter.toUpperCase()}`;
}

/** The shortcut of `letter` as aria-keyshortcuts names it, such as "Meta+K" or "Control+K". */
export function ariaShortcut(letter: string): string {
  return `${isMac() ? "Meta" : "Control"}+${letter.toUpperCase()}`;
}
