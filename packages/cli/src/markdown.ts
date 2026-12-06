// Markdown in a one-line summary. The page's JSON gives a short line of what a member wrote, such as
// a run's needs or a member's last words, with its Markdown marks taken out. The page draws the
// Markdown of a whole message itself.

/**
 * The text with its Markdown marks taken out, for a one-line summary: a fence's backticks, a
 * heading's or a quote's mark, bold, italics and code marks, and a link's address. A list's marks
 * stay, since "1." and "-" still read as a list on one line.
 */
export function plain(text: string): string {
  return text
    .replace(/^ {0,3}(`{3,}|~{3,}).*$/gm, "")
    .replace(/^ {0,3}(#{1,6}\s+|>\s?)/gm, "")
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1")
    .replace(/(\*\*|__)(?=\S)([^\n]*?\S)\1/g, "$2")
    .replace(/(^|[\s(])\*(?=\S)([^*\n]*?\S)\*(?=$|[\s).,;:!?])/gm, "$1$2")
    .replace(/`([^`\n]+)`/g, "$1");
}
