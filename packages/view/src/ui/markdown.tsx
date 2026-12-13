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
 * size, at weight 500, as every bold word of the page is (decision 86). A list that no list item
 * holds has no left padding and its markers inside, so its marker starts at the paragraph's left
 * edge and a wrapped line goes back to that edge. A nested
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
    if (node.type === "element" && HEADINGS.has(tag)) addStyle(node, "font-size: 1em; font-weight: 500");
    for (const child of node.children) walk(child, inItem || tag === "li");
  };
  walk(tree, false);
};

/**
 * A document's plugin: Markdown turns a character reference into its character while it parses,
 * so each text node of the parsed tree is escaped again, as rehypeVisible does. It adds no style:
 * the .doc rules of style.css give the document its look.
 */
const rehypeVisibleText = () => (tree: MdNode) => {
  const walk = (node: MdNode) => {
    if (node.type === "text" && node.value !== undefined) node.value = visibleLines(node.value);
    for (const child of node.children ?? []) walk(child);
  };
  walk(tree);
};

/** Moves each heading one level down, h1 to h2 and so on, and leaves an h6 as it is. */
const rehypeUnder = () => (tree: MdNode) => {
  const walk = (node: MdNode) => {
    const level = /^h([1-5])$/.exec(node.tagName ?? "")?.[1];
    if (node.type === "element" && level) node.tagName = `h${Number(level) + 1}`;
    for (const child of node.children ?? []) walk(child);
  };
  walk(tree);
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
 * A document's parts: the thread's, and a code block and a table that each scroll sideways inside
 * their own box. Each such box takes the focus with the Tab key, so the keyboard can scroll it and
 * axe's scrollable-region-focusable rule holds, as on the workflow page's source.
 */
const DOC_COMPONENTS: Components = {
  ...COMPONENTS,
  pre({ children }) {
    return <pre tabIndex={0}>{children}</pre>;
  },
  table({ children }) {
    return (
      <div className="doc-table" tabIndex={0}>
        <table>{children}</table>
      </div>
    );
  },
};

/**
 * `children` rendered as markdown in a div of `className`. Each hidden character shows as its code
 * (visible.ts), since an agent may have written the text, and raw HTML stays text in both variants.
 *
 * The chat variant, the default, is a message of the thread, in a div such as E's .mt or .rbox. It
 * has E's plain chat look, which rehypeVisible gives through style props.
 *
 * The doc variant is a document, such as a skill's body or an agent's instructions, in a div of
 * .doc and `className`. Its elements carry no style of their own, and the .doc rules of style.css
 * give the headings their steps, the lists their markers and the code and tables their boxes.
 *
 * `under` moves each heading one level down, for a document under a page's own h1, such as an
 * artifact of a run, so the page keeps one h1.
 */
export function Markdown({ children, className, variant = "chat", under = false }: { children: string; className?: string; variant?: "chat" | "doc"; under?: boolean }) {
  const doc = variant === "doc";
  const plugins = [doc ? rehypeVisibleText : rehypeVisible, ...(under ? [rehypeUnder] : [])];
  return (
    <div className={doc ? ["doc", className].filter(Boolean).join(" ") : className}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={plugins} components={doc ? DOC_COMPONENTS : COMPONENTS}>
        {visibleLines(children.replace(/\r\n?/g, "\n"))}
      </ReactMarkdown>
    </div>
  );
}
