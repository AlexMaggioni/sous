import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { visibleLines } from "../visible.ts";

// Markdown an agent or the person wrote, such as a message in the thread, with GitHub's tables,
// task lists and strikethrough. Raw HTML stays text: react-markdown, with no rehype-raw, turns each
// raw node into a text node.

// A node of the HTML tree, as a rehype plugin sees it, with the source lines it came from.
type MdNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: MdNode[];
  position?: { start: { line: number }; end: { line: number } };
};

/** The parents whose line-break text nodes only sit between blocks. */
const BLOCKS = new Set(["ul", "ol", "li", "blockquote", "table", "thead", "tbody", "tfoot", "tr"]);

/** The parents whose children follow one another as blocks, as E's lines do. */
const FLOWS = new Set(["root", "blockquote", "li"]);

/** The elements that sit as a block of lines. */
const BLOCK_TAGS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "pre", "blockquote", "table", "hr", "div"]);

const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

const LISTS = new Set(["ul", "ol"]);

/** Adds `css` to the style of `node`. */
function addStyle(node: MdNode, css: string): void {
  const style = typeof node.properties?.style === "string" ? `${node.properties.style}; ` : "";
  node.properties = { ...node.properties, style: `${style}${css}` };
}

/**
 * The source line `node` ends on: that of its last child that has a place in the source, else its
 * own. A list in a blockquote ends on the "> " of the blank line after it, its last item does not.
 */
function lastLine(node: MdNode): number | undefined {
  const last = [...(node.children ?? [])].reverse().find((child) => child.position);
  return last ? lastLine(last) : node.position?.end.line;
}

/** Whether the source has a blank line between `before` and `node`. */
function blankBetween(before: MdNode | undefined, node: MdNode): boolean {
  const end = before && lastLine(before);
  if (end === undefined || !node.position) return false;
  return node.position.start.line - end > 1;
}

/** Sets each of `children` that `isBlock` picks one line (1lh) under the one before it when the source has a blank line between them, else 0. */
function spaceBlocks(children: MdNode[], isBlock: (child: MdNode) => boolean): void {
  let before: MdNode | undefined;
  for (const child of children) {
    if (child.type !== "element" || !isBlock(child)) continue;
    addStyle(child, `margin: ${blankBetween(before, child) ? "1lh" : "0"} 0 0`);
    before = child;
  }
}

/**
 * Markdown turns a character reference such as &#x202E; into its character while it parses, after
 * the text was escaped, so every text node of the parsed tree is escaped again. The line breaks that
 * sit only between two blocks go, since E's message boxes keep the text's own line breaks
 * (white-space: pre-wrap), and they would show as blank lines.
 *
 * E prints a message as pre-wrap text, so a blank line is one empty line, lines with none between
 * them touch, "## New" is a line of the text's own size, and "1. item" and "- item" start at the
 * text's left edge. The blocks keep that look through their style props. A block sits one line (1lh)
 * under the block before it only when the source has a blank line between them, else it touches it,
 * in the root, in a blockquote and in a list item, and so does a list's item after the item before
 * it. The first block sits at the top, and no block adds space under it. A heading is the text's own
 * size, in bold. A list that no list item holds has no left padding and its markers inside, so its
 * marker starts at the paragraph's left edge and a wrapped line goes back to that edge. A nested
 * list indents 2ch under its item. A ul's marker is "- " and an ol's is a number. A task list item
 * shows its checkbox and no marker. A list item whose first child is a paragraph shows that
 * paragraph inline, so the marker sits on the paragraph's first line.
 */
const rehypeVisible = () => (tree: MdNode) => {
  const walk = (node: MdNode, inItem: boolean) => {
    if (node.type === "text" && node.value !== undefined) node.value = visibleLines(node.value);
    if (!node.children) return;
    const tag = node.tagName ?? "";
    if (node.type === "root" || BLOCKS.has(tag)) {
      node.children = node.children.filter((child) => !(child.type === "text" && /^\n+$/.test(child.value ?? "")));
    }
    if (node.type === "root" || FLOWS.has(tag)) spaceBlocks(node.children, (child) => BLOCK_TAGS.has(child.tagName ?? ""));
    if (node.type === "element" && LISTS.has(tag)) {
      spaceBlocks(node.children, (child) => child.tagName === "li");
      addStyle(node, `padding: ${inItem ? "0 0 0 2ch" : "0"}; list-style-position: inside`);
      if (tag === "ul") addStyle(node, 'list-style-type: "- "');
    }
    if (node.type === "element" && tag === "li") {
      const className = node.properties?.className;
      if (Array.isArray(className) && className.includes("task-list-item")) addStyle(node, "list-style-type: none");
      const first = node.children.find((child) => child.type === "element");
      if (first?.tagName === "p") addStyle(first, "display: inline");
    }
    if (node.type === "element" && HEADINGS.has(tag)) addStyle(node, "font-size: 1em; font-weight: 600");
    for (const child of node.children) walk(child, inItem || tag === "li");
  };
  walk(tree, false);
};

const COMPONENTS: Components = {
  // A task list item wraps its checkbox and its text in a label, so the checkbox has a name. Each
  // item keeps the style rehypeVisible gives it.
  li({ className, style, children }) {
    if (!className?.includes("task-list-item")) return <li className={className} style={style}>{children}</li>;
    return (
      <li className={className} style={style}>
        <label>{children}</label>
      </li>
    );
  },
  a({ href, children }) {
    const outside = !!href && /^https?:/.test(href);
    return (
      <a href={href} {...(outside ? { target: "_blank", rel: "noreferrer" } : {})}>
        {children}
      </a>
    );
  },
};

/**
 * `children` rendered as markdown in a div of `className`, such as E's .mt or .rbox. Each hidden
 * character shows as its code (visible.ts), since an agent may have written the text.
 */
export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={className}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeVisible]} components={COMPONENTS}>
        {visibleLines(children.replace(/\r\n?/g, "\n"))}
      </ReactMarkdown>
    </div>
  );
}
