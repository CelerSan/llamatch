import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { MessageSquare, Search } from "lucide-react";
import { type KeyboardEvent, useId, useState } from "react";
import { useNavigate } from "react-router";
import { conversationKeys, listConversations } from "../api/conversations.ts";
import Dialog from "../components/ui/Dialog.tsx";

function normalize(text: string) {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

/** Ctrl + K: finds a conversation by its title (case and accents ignored). ↑ ↓ to move,
 * Enter to open, Escape to close. */
export default function SearchDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation(["layout", "common"]);
  return (
    <Dialog title={t("search.title")} open={open} onOpenChange={onOpenChange}>
      {open && <SearchBox onDone={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function SearchBox({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation(["layout", "common"]);
  const navigate = useNavigate();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const conversations = useQuery({ queryKey: conversationKeys.list, queryFn: listConversations });
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const results = (conversations.data ?? [])
    .filter((c) => words.every((w) => normalize(c.title).includes(w)))
    .slice(0, 50);
  const current = results[Math.min(active, results.length - 1)];

  function open(id: string) {
    navigate(`/c/${id}`);
    onDone();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!results.length) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (Math.min(i, results.length - 1) + step + results.length) % results.length);
    } else if (event.key === "Enter" && current) {
      event.preventDefault();
      open(current.id);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 rounded-md border border-border-strong bg-surface px-3 focus-within:border-accent">
        <Search size={16} aria-hidden className="text-fg-muted" />
        <input
          role="combobox"
          aria-label={t("search.field")}
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={current ? `${listId}-${current.id}` : undefined}
          autoFocus
          autoComplete="off"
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
      <div id={listId} role="listbox" aria-label={t("search.results")} className="max-h-80 overflow-y-auto">
        {results.length === 0 && (
          <p className="px-2 py-3 text-sm text-fg-muted">
            {conversations.isPending ? t("common:loading") : t("search.none")}
          </p>
        )}
        {results.map((conversation) => (
          <div
            key={conversation.id}
            id={`${listId}-${conversation.id}`}
            role="option"
            aria-selected={conversation === current}
            onMouseMove={() => setActive(results.indexOf(conversation))}
            onClick={() => open(conversation.id)}
            className="flex cursor-default items-center gap-2 rounded-md px-2.5 py-2 text-sm text-fg aria-selected:bg-surface-hover"
          >
            <MessageSquare size={14} aria-hidden className="shrink-0 text-fg-muted" />
            <span className="truncate">{conversation.title}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
