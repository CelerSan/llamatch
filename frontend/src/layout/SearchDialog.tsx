import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { MessageSquare, Search } from "lucide-react";
import { type RefObject, type KeyboardEvent, useEffect, useId, useState } from "react";
import { useNavigate } from "react-router";
import { conversationKeys, listConversations } from "../api/conversations.ts";
import { searchConversations, type SearchResult } from "../api/search.ts";
import Dialog from "../components/ui/Dialog.tsx";
import { conversationPath } from "../workspaces/paths.ts";
import { useWorkspaces } from "../workspaces/workspacesContext.ts";
import MarkedText from "./MarkedText.tsx";
import { markWords, matches, searchWords } from "./titleSearch.ts";

/** Time (ms) without typing before the messages are searched. */
const TYPING_PAUSE = 150;
const MAX_RESULTS = 50;

/** Ctrl + K: finds a conversation by its title or its messages (case and accents ignored), in
 * every workspace of the user; with several workspaces, each result says its own. ↑ ↓ to move,
 * Enter to open (on the message found), Escape to close. */
export default function SearchDialog({
  open,
  onOpenChange,
  fallbackFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fallbackFocus?: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation(["layout", "common"]);
  return (
    <Dialog title={t("search.title")} open={open} onOpenChange={onOpenChange} fallbackFocus={fallbackFocus} className="max-w-2xl">
      {open && <SearchBox onDone={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function SearchBox({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation(["layout", "common"]);
  const navigate = useNavigate();
  const { workspaces, active: activeWorkspace } = useWorkspaces();
  const names = new Map(workspaces.map((w) => [w.id, w.name]));
  const listId = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const words = searchWords(query);

  // The messages are searched by the server, once the user stops typing.
  const typed = query.trim();
  const [asked, setAsked] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setAsked(typed), TYPING_PAUSE);
    return () => clearTimeout(timer);
  }, [typed]);
  const search = useQuery({
    queryKey: ["search", asked],
    queryFn: ({ signal }) => searchConversations(asked, signal),
    enabled: asked !== "",
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  const searching = typed !== "" && (typed !== asked || search.isFetching);

  // The titles are already here: shown at once (and even for a piece of a word), before the
  // other conversations found by the server.
  const conversations = useQuery({ queryKey: conversationKeys.list, queryFn: listConversations });
  const inMessages = typed && asked ? (search.data ?? []) : [];
  const byId = new Map(inMessages.map((r) => [r.conversation.id, r]));
  const titles: SearchResult[] = (conversations.data ?? [])
    .filter((c) => matches(c.title, words))
    .map((c) => byId.get(c.id) ?? { conversation: c, message_id: null, excerpt: [] });
  const inTitles = new Set(titles.map((r) => r.conversation.id));
  const results = [...titles, ...inMessages.filter((r) => !inTitles.has(r.conversation.id))].slice(
    0,
    MAX_RESULTS,
  );
  const current = results[Math.min(active, results.length - 1)];

  function open({ conversation, message_id }: SearchResult) {
    navigate(
      conversationPath(conversation.workspace_id ?? activeWorkspace?.id, conversation.id),
      message_id === null ? undefined : { state: { message: message_id } },
    );
    onDone();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!results.length) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = (Math.min(active, results.length - 1) + step + results.length) % results.length;
      setActive(next);
      document
        .getElementById(`${listId}-${results[next].conversation.id}`)
        ?.scrollIntoView?.({ block: "nearest" });
    } else if (event.key === "Enter" && current) {
      event.preventDefault();
      open(current);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 rounded-md border border-border-strong bg-surface px-3 focus-within:border-accent focus-within:ring-1 focus-within:ring-accent">
        <Search size={16} aria-hidden className="text-fg-muted" />
        <input
          role="combobox"
          aria-label={t("search.field")}
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={current ? `${listId}-${current.conversation.id}` : undefined}
          autoFocus
          autoComplete="off"
          maxLength={200}
          placeholder={t("search.placeholder")}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className="h-10 w-full bg-transparent text-sm text-fg outline-none placeholder:text-fg-muted focus-visible:outline-none"
        />
      </div>
      {search.isError && typed && (
        <p role="alert" className="px-2 text-sm text-danger">
          {search.error.message}
        </p>
      )}
      <div id={listId} role="listbox" aria-label={t("search.results")} className="max-h-[60vh] overflow-y-auto">
        {results.length === 0 && (
          <p className="px-2 py-3 text-sm text-fg-muted">
            {conversations.isPending || searching ? t("common:loading") : t("search.none")}
          </p>
        )}
        {results.map((result, index) => (
          <div
            key={result.conversation.id}
            id={`${listId}-${result.conversation.id}`}
            role="option"
            aria-selected={result === current}
            onMouseMove={() => setActive(index)}
            onClick={() => open(result)}
            className="flex cursor-default items-start gap-2 rounded-md px-2.5 py-2 text-sm text-fg aria-selected:bg-surface-hover"
          >
            <MessageSquare size={14} aria-hidden className="mt-[3px] shrink-0 text-fg-muted" />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate">
                  <MarkedText parts={markWords(result.conversation.title, words)} />
                </span>
                {workspaces.length > 1 && result.conversation.workspace_id && (
                  <>
                    {" " /* separates the two names for screen readers */}
                    <span className="max-w-32 shrink-0 truncate text-xs text-fg-muted">
                      {names.get(result.conversation.workspace_id)}
                    </span>
                  </>
                )}
              </div>
              {result.excerpt.length > 0 && (
                <p className="mt-0.5 line-clamp-2 text-xs wrap-anywhere text-fg-muted">
                  <MarkedText parts={result.excerpt} />
                </p>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
