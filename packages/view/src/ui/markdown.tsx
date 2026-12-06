import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { visibleLines } from "../visible.ts";

// Markdown an agent or the person wrote, such as a message in the thread, with GitHub's tables,
// task lists and strikethrough. Raw HTML stays text: react-markdown, with no rehype-raw, turns each
// raw node into a text node.

// A node of the HTML tree, as a rehype plugin sees it.
type MdNode = { type: string; tagName?: string; value?: string; children?: MdNode[] };

/** The parents whose line-break text nodes only sit between blocks. */
const BLOCKS = new Set(["ul", "ol", "li", "blockquote", "table", "thead", "tbody", "tfoot", "tr"]);

/**
 * Markdown turns a character reference such as &#x202E; into its character while it parses, after
 * the text was escaped, so every text node of the parsed tree is escaped again. The line breaks that
 * sit only between two blocks go, since E's message boxes keep the text's own line breaks
 * (white-space: pre-wrap), and they would show as blank lines.
 */
const rehypeVisible = () => (tree: MdNode) => {
  const walk = (node: MdNode) => {
    if (node.type === "text" && node.value !== undefined) node.value = visibleLines(node.value);
    if (!node.children) return;
    if (node.type === "root" || BLOCKS.has(node.tagName ?? "")) {
      node.children = node.children.filter((child) => !(child.type === "text" && /^\n+$/.test(child.value ?? "")));
    }
    node.children.forEach(walk);
  };
  walk(tree);
};

const COMPONENTS: Components = {
  // A task list item wraps its checkbox and its text in a label, so the checkbox has a name.
  li({ className, children }) {
    if (!className?.includes("task-list-item")) return <li className={className}>{children}</li>;
    return (
      <li className={className}>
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
