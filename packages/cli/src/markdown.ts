// The Markdown of the page: what a member hands on, or says in its transcript, kept readable. It
// escapes every character HTML gives a meaning to, then makes paragraphs, lists, fenced code,
// quotes, headings, rules, inline code, bold, italics and links to http and https addresses.
// A table stays as monospaced text. A single line break stays a line break, as in a comment on
// GitHub, since agents write short lines that belong apart.

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** The text with each character HTML gives a meaning to written as an entity. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ENTITIES[char]!);
}

/** Bold and italics in text that holds no code span and no link. */
function emphasis(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*(?=\S)([^*\n]*?\S)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])\*(?=\S)([^*\n]*?\S)\*(?=$|[\s).,;:!?])/g, "$1<em>$2</em>");
}

/** A link written [text](address), or an address alone. Only http and https addresses become links. */
const LINK = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]])/g;

/** Links, bold and italics in text that holds no code span. */
function spans(text: string): string {
  let html = "";
  let last = 0;
  for (const match of text.matchAll(LINK)) {
    const [whole, label, address, bare] = match;
    const href = escapeHtml(address ?? bare!);
    html += `${emphasis(text.slice(last, match.index))}<a href="${href}" target="_blank" rel="noreferrer">${label === undefined ? href : emphasis(label)}</a>`;
    last = match.index + whole.length;
  }
  return html + emphasis(text.slice(last));
}

/** One line of text with its inline Markdown: `code` first, so nothing inside it changes. */
function inline(text: string): string {
  return text
    .split(/(`[^`\n]+`)/)
    .map((part, at) => (at % 2 === 1 ? `<code>${escapeHtml(part.slice(1, -1))}</code>` : spans(part)))
    .join("");
}

const FENCE = /^\s*(```+|~~~+)/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const TABLE = /^\s*\|.*\|\s*$/;

const indentOf = (line: string) => /^\s*/.exec(line)![0].length;
const starts = (line: string) => FENCE.test(line) || ITEM.test(line) || HEADING.test(line) || QUOTE.test(line) || RULE.test(line) || TABLE.test(line);

/** The lines of a list from `at`, as HTML, and the line after it. An item's deeper lines are its own Markdown. */
function list(lines: string[], at: number): { html: string; next: number } {
  const first = ITEM.exec(lines[at]!)!;
  const indent = first[1]!.length;
  const ordered = /\d/.test(first[2]!);
  const items: string[][] = [];
  for (; at < lines.length; at++) {
    const line = lines[at]!;
    const item = ITEM.exec(line);
    if (item && item[1]!.length === indent && /\d/.test(item[2]!) === ordered) {
      items.push([item[3]!]);
      continue;
    }
    if (line.trim() === "") {
      // A blank line ends the list, unless the next line goes on inside it.
      const next = lines[at + 1];
      if (next !== undefined && next.trim() !== "" && (indentOf(next) > indent || ITEM.exec(next)?.[1]!.length === indent)) {
        items.at(-1)!.push("");
        continue;
      }
      break;
    }
    if (indentOf(line) > indent || !starts(line)) {
      items.at(-1)!.push(line.slice(Math.min(indentOf(line), indent + 2)));
      continue;
    }
    break;
  }
  const tag = ordered ? "ol" : "ul";
  const number = Number.parseInt(first[2]!, 10);
  const start = ordered && number !== 1 ? ` start="${number}"` : "";
  const body = items.map((item) => {
    const html = markdown(item.join("\n"));
    // An item with no blank line in it is one line of text, with no paragraph around it.
    return `<li>${item.includes("") ? html : html.replace(/^<p>([\s\S]*?)<\/p>/, "$1")}</li>`;
  });
  return { html: `<${tag}${start}>\n${body.join("\n")}\n</${tag}>`, next: at };
}

/** The text as HTML. */
export function markdown(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at]!;
    const fence = FENCE.exec(line);
    if (fence) {
      const code: string[] = [];
      for (at++; at < lines.length && !lines[at]!.trim().startsWith(fence[1]!); at++) code.push(lines[at]!);
      at++;
      out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
      continue;
    }
    if (line.trim() === "") {
      at++;
      continue;
    }
    if (RULE.test(line)) {
      out.push("<hr>");
      at++;
      continue;
    }
    if (ITEM.test(line)) {
      const made = list(lines, at);
      out.push(made.html);
      at = made.next;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      out.push(`<p class="heading"><strong>${inline(heading[1]!)}</strong></p>`);
      at++;
      continue;
    }
    if (QUOTE.test(line)) {
      const quoted: string[] = [];
      for (; at < lines.length && QUOTE.test(lines[at]!); at++) quoted.push(QUOTE.exec(lines[at]!)![1]!);
      out.push(`<blockquote>${markdown(quoted.join("\n"))}</blockquote>`);
      continue;
    }
    if (TABLE.test(line)) {
      const rows: string[] = [];
      for (; at < lines.length && TABLE.test(lines[at]!); at++) rows.push(lines[at]!.trim());
      out.push(`<pre class="table">${escapeHtml(rows.join("\n"))}</pre>`);
      continue;
    }
    const paragraph: string[] = [];
    for (; at < lines.length && lines[at]!.trim() !== "" && (paragraph.length === 0 || !starts(lines[at]!)); at++) paragraph.push(lines[at]!.trim());
    out.push(`<p>${paragraph.map(inline).join("<br>\n")}</p>`);
  }
  return out.join("\n");
}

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
