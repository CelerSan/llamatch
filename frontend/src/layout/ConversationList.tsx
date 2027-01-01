import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { conversationKeys, listConversations } from "../api/conversations.ts";
import Spinner from "../components/ui/Spinner.tsx";
import { conversationPath } from "../workspaces/paths.ts";
import { useWorkspaces } from "../workspaces/workspacesContext.ts";
import ConversationDialogs from "./ConversationDialogs.tsx";
import ConversationItem from "./ConversationItem.tsx";
import { groupByDate } from "./dateGroups.ts";
import { useConversationActions } from "./useConversationActions.ts";

/** The conversations of the active workspace, grouped by date (most recent first) after
 * the pinned ones, each with its "…" menu. All the user's conversations are loaded at once,
 * so changing workspace is immediate and the search finds them all. */
export default function ConversationList() {
  const { t } = useTranslation("layout");
  const { active, isLoading } = useWorkspaces();
  const actions = useConversationActions();
  const query = useQuery({ queryKey: conversationKeys.list, queryFn: listConversations });
  const conversations = query.data?.filter(
    (c) => !active || (c.workspace_id ?? active.id) === active.id,
  );

  return (
    <nav
      aria-label={t("conversations.list")}
      className="relative min-h-0 flex-1 overflow-y-auto px-2"
      data-scroll-area
    >
      {(query.isPending || isLoading) && (
        <div className="flex justify-center py-4">
          <Spinner size={20} />
        </div>
      )}
      {query.isError && <p className="px-3 py-2 text-sm text-danger">{query.error.message}</p>}
      {!isLoading && conversations?.length === 0 && (
        <p className="px-3 py-2 text-sm text-fg-muted">{t("conversations.none")}</p>
      )}
      {!isLoading &&
        conversations &&
        groupByDate(conversations).map((group) => (
          <section key={group.label} aria-label={group.label} className="pb-2">
            <h2 className="px-3 pt-2 pb-1 text-xs font-medium text-fg-muted">{group.label}</h2>
            <ul className="space-y-0.5">
              {group.conversations.map((conversation) => (
                <li key={conversation.id}>
                  <ConversationItem
                    conversation={conversation}
                    to={conversationPath(active?.id, conversation.id)}
                    actions={actions}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
      <ConversationDialogs actions={actions} />
    </nav>
  );
}
