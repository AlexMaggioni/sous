// Markdown in a one-line summary, carried from sous 0.2.0's packages/cli/src/markdown.ts. A notification gives
// a short line of what an agent wrote, such as a question or a result, with its Markdown marks
// taken out.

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
