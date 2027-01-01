import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { CopyPlus, MessageSquare, Sparkles, Wrench, X } from "lucide-react";
import { conversationKeys, getConversationTree, type TreeNode } from "../api/conversations.ts";
import { cn } from "../components/ui/cn.ts";
import IconButton from "../components/ui/IconButton.tsx";
import Spinner from "../components/ui/Spinner.tsx";

type TreePanelProps = {
  conversationId: string;
  /** Messages of the branch being shown (highlighted). */
  activeIds: Set<number>;
  onSelect: (messageId: number) => void;
  onDuplicate: (messageId: number) => void;
  onClose: () => void;
  busy?: boolean;
};

type NodeProps = Omit<TreePanelProps, "conversationId" | "onClose"> & { node: TreeNode };

/** One message of the tree: click to show its branch; duplicate from it. */
function NodeRow({ node, activeIds, onSelect, onDuplicate, busy }: NodeProps) {
  const { t } = useTranslation("chat");
  const active = activeIds.has(node.id);
  const Icon = node.role === "user" ? MessageSquare : Sparkles;
  const tools = node.tool_calls ?? 0;
  const role =
    node.role === "user"
      ? t("tree.question")
      : node.model
        ? t("tree.answer_model", { model: node.model })
        : t("tree.answer");
  const who = tools ? t("tree.tools", { who: role, count: tools }) : role;
  const excerpt = node.excerpt || t("tree.empty");
  return (
    <div className="group/node flex items-center gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={() => onSelect(node.id)}
        aria-current={active ? "true" : undefined}
        aria-label={t("tree.row", { who, excerpt })}
        title={node.model ?? undefined}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left text-sm transition-colors",
          "disabled:pointer-events-none",
          active ? "bg-accent-soft text-accent-strong" : "text-fg hover:bg-surface-hover",
        )}
      >
        <Icon size={14} aria-hidden className="shrink-0" />
        <span className="truncate">{excerpt}</span>
        {tools > 0 && (
          <span className="ml-auto flex shrink-0 items-center gap-0.5 text-xs text-fg-muted">
            <Wrench size={12} aria-hidden />
            {tools}
          </span>
        )}
      </button>
      <IconButton
        label={t("actions.duplicate")}
        icon={<CopyPlus size={14} aria-hidden />}
        size="sm"
        disabled={busy}
        onClick={() => onDuplicate(node.id)}
        className="opacity-0 group-hover/node:opacity-100 focus-visible:opacity-100 max-md:opacity-100 [@media(hover:none)]:opacity-100"
      />
    </div>
  );
}

/** A straight line of messages, then its branches (indented) where it splits. Keeps long
 * conversations compact: only forks move to the right. */
function Chain(props: NodeProps) {
  const { t } = useTranslation("chat");
  const rows: TreeNode[] = [];
  let node: TreeNode | undefined = props.node;
  while (node) {
    rows.push(node);
    node = node.children.length === 1 ? node.children[0] : undefined;
  }
  const last = rows[rows.length - 1];
  return (
    <>
      {rows.map((row) => (
        <li key={row.id}>
          <NodeRow {...props} node={row} />
        </li>
      ))}
      {last.children.length > 1 && (
        <li>
          <ul className="space-y-1 border-l-2 border-border pl-2" aria-label={t("tree.branches")}>
            {last.children.map((child) => (
              <li key={child.id} className="space-y-0.5">
                <ul className="space-y-0.5">
                  <Chain {...props} node={child} />
                </ul>
              </li>
            ))}
          </ul>
        </li>
      )}
    </>
  );
}

/** Right panel: the whole conversation as a tree, the branch shown highlighted. */
export default function TreePanel({ conversationId, onClose, ...props }: TreePanelProps) {
  const { t } = useTranslation("chat");
  const tree = useQuery({
    queryKey: conversationKeys.tree(conversationId),
    queryFn: () => getConversationTree(conversationId),
  });
  return (
    <aside
      aria-label={t("tree.title")}
      className={cn(
        "flex w-80 shrink-0 flex-col border-l border-border bg-surface-muted",
        // On a phone: a panel over the conversation.
        "max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-30 max-md:w-[min(20rem,90vw)] max-md:shadow-pop",
      )}
    >
      <div className="flex h-14 shrink-0 items-center justify-between px-4">
        <h2 className="text-sm font-medium">{t("tree.title")}</h2>
        <IconButton label={t("tree.close")} icon={<X size={16} aria-hidden />} size="sm" onClick={onClose} />
      </div>
      <div className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-4" data-scroll-area>
        {tree.isPending && (
          <div className="flex justify-center py-6">
            <Spinner size={24} />
          </div>
        )}
        {tree.isError && <p className="px-2 text-sm text-danger">{tree.error.message}</p>}
        {tree.data?.roots.length === 0 && (
          <p className="px-2 text-sm text-fg-muted">{t("tree.none")}</p>
        )}
        {tree.data && tree.data.roots.length > 0 && (
          <ul className="space-y-0.5">
            {tree.data.roots.length === 1 ? (
              <Chain {...props} node={tree.data.roots[0]} />
            ) : (
              <li>
                <ul className="space-y-1 border-l-2 border-border pl-2" aria-label={t("tree.branches")}>
                  {tree.data.roots.map((root) => (
                    <li key={root.id}>
                      <ul className="space-y-0.5">
                        <Chain {...props} node={root} />
                      </ul>
                    </li>
                  ))}
                </ul>
              </li>
            )}
          </ul>
        )}
      </div>
    </aside>
  );
}
