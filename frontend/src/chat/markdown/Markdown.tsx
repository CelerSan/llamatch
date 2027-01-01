import i18n from "../../i18n/index.ts";
import type { Element } from "hast";
import type { ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { cn } from "../../components/ui/cn.ts";
import CitationButton from "../CitationButton.tsx";
import { rehypeCitations, useSources } from "../citations.ts";
import CodeBlock from "./CodeBlock.tsx";
import { codeText, languageOf } from "./codeText.ts";
import { normalizeMath } from "./normalizeMath.ts";
import remarkHtmlAsText from "./remarkHtmlAsText.ts";

/** react-markdown passes its internal tree node to components: never forward it to the DOM. */
function domProps<T extends { node?: unknown }>(props: T): Omit<T, "node"> {
  const copy = { ...props };
  delete copy.node;
  return copy;
}

function isExternal(href: string | undefined) {
  return !!href && /^(https?:)?\/\//i.test(href);
}

/** An image of Llamatch itself (an address on this site, or data held by the page). */
function isLocalImage(src: string) {
  return (src.startsWith("/") && !src.startsWith("//")) || /^(data:image\/|blob:)/i.test(src);
}

function siteOf(src: string) {
  try {
    const url = new URL(src.startsWith("//") ? `https:${src}` : src);
    return url.protocol === "http:" || url.protocol === "https:" ? url.host : "";
  } catch {
    return "";
  }
}

function externalImageLabel(alt: string, site: string) {
  const image = alt
    ? i18n.t("chat:markdown.external_image_named", { alt })
    : i18n.t("chat:markdown.external_image");
  return site ? i18n.t("chat:markdown.on_site", { image, site }) : image;
}

// Components of react-markdown (not hooks-friendly): texts read with i18n.t at each render.
const components: Components = {
  // External links open in a new tab, without giving it access to Llamatch.
  a(props) {
    return isExternal(props.href) ? (
      <a {...domProps(props)} target="_blank" rel="noopener noreferrer" />
    ) : (
      <a {...domProps(props)} />
    );
  },
  // Step 33b: an image is shown only when it comes from Llamatch itself. An outside image
  // would be downloaded without any click, and its address can carry the conversation to
  // another site (an instruction hidden in a document or a tool result is enough): it
  // becomes a link naming the site, opened only if the user wants to.
  img(props) {
    const { src, alt } = domProps(props);
    const source = typeof src === "string" ? src : "";
    if (isLocalImage(source)) return <img {...domProps(props)} />;
    const site = siteOf(source);
    return (
      <a
        href={site ? (source.startsWith("//") ? `https:${source}` : source) : undefined}
        target="_blank"
        rel="noopener noreferrer"
        className="external-image"
        title={source}
      >
        {externalImageLabel(typeof alt === "string" ? alt : "", site)}
      </a>
    );
  },
  pre({ node, children }) {
    const code = node?.children.find(
      (child): child is Element => child.type === "element" && child.tagName === "code",
    );
    const className = code?.properties.className;
    const classes = Array.isArray(className) ? className.join(" ") : String(className ?? "");
    return (
      <CodeBlock language={languageOf(classes)} code={codeText(code).replace(/\n$/, "")}>
        {children}
      </CodeBlock>
    );
  },
  // Task list boxes (read-only) get a name for screen readers.
  input(props) {
    return props.type === "checkbox" ? (
      <input {...domProps(props)} aria-label={i18n.t(props.checked ? "chat:markdown.task_done" : "chat:markdown.task_todo")} />
    ) : (
      <input {...domProps(props)} />
    );
  },
  // The only buttons of an answer: the numbers of its sources (step 48, rehypeCitations).
  button({ node }) {
    return <CitationButton n={Number(node?.properties.dataSource)} />;
  },
  // Wide tables scroll sideways inside the reading column.
  table(props) {
    return (
      <div className="table-wrapper">
        <table {...domProps(props)} />
      </div>
    );
  },
};

type MarkdownProps = {
  children: string;
  className?: string;
  /** Drawn another way than in the thread (step 66: a page saved on its own). */
  replace?: Components;
};

/** Renders a model's answer: GitHub-flavoured Markdown (tables, task lists, strikethrough),
 * coloured code, formulas (KaTeX, see normalizeMath.ts), no raw HTML. Works on unfinished text while it streams (an unclosed code
 * block is shown as code). */
export default function Markdown({ children, className, replace }: MarkdownProps): ReactNode {
  const { sources } = useSources();
  return (
    <div className={cn("markdown", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: false }], remarkHtmlAsText]}
        rehypePlugins={[
          [rehypeCitations, { numbers: new Set(sources.map((s) => s.n)) }],
          // Formulas first (they must not become code blocks), then code colouring.
          [
            rehypeKatex,
            // Unknown commands are shown in the theme's danger colour (readable in both themes).
            { strict: "ignore", throwOnError: false, errorColor: "var(--ll-danger)" },
          ],
          [rehypeHighlight, { detect: false }],
        ]}
        components={replace ? { ...components, ...replace } : components}
      >
        {normalizeMath(children)}
      </ReactMarkdown>
    </div>
  );
}
