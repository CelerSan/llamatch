import { useTranslation } from "react-i18next";
import { Check, Copy } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useToast } from "../../components/ui/toastContext.ts";

type CodeBlockProps = {
  language: string | null;
  /** The code as plain text (what Copy puts in the clipboard). */
  code: string;
  /** The coloured code. */
  children: ReactNode;
};

/** A block of code: its language and a Copy button above, the coloured code below
 * (scrolls sideways instead of wrapping). */
export default function CodeBlock({ language, code, children }: CodeBlockProps) {
  const { t } = useTranslation();
  const notify = useToast();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      notify({ title: t("chat:code.copy_failed"), tone: "error" });
    }
  }
  return (
    <div className="code-block overflow-hidden rounded-lg border border-border bg-surface-muted">
      <div className="flex items-center justify-between border-b border-border px-3 py-1.5">
        <span className="font-mono text-xs text-fg-muted">{language ?? "texte"}</span>
        <button
          type="button"
          onClick={() => void copy()}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg"
        >
          {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
          {copied ? t("actions.copied") : t("actions.copy")}
        </button>
      </div>
      <pre className="overflow-x-auto p-4 text-sm leading-6">{children}</pre>
    </div>
  );
}
