import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Message } from "../api/conversations.ts";
import { answerPersona, listPersonas, PERSONAS_KEY } from "../api/personas.ts";
import Avatar from "../components/ui/Avatar.tsx";
import { readingStats, writingStats } from "./messageStats.ts";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span className="shrink-0">
        {label}
        <span className="sr-only"> : </span>
      </span>
      <span className="min-w-0 text-right break-words text-fg tabular-nums">{children}</span>
    </div>
  );
}

/** The persona that wrote an answer (step 42): its present picture and name; those of the
 * answer once deleted. */
function PersonaName({ persona }: { persona: { id: string; name: string } }) {
  const personas = useQuery({ queryKey: PERSONAS_KEY, queryFn: listPersonas });
  const now = personas.data?.find((p) => p.id === persona.id);
  const name = now?.name ?? persona.name;
  return (
    <span className="inline-flex max-w-full items-center gap-1.5" data-testid="answer-persona">
      <Avatar name={name} src={now?.avatar_url ?? undefined} size={18} />
      <span className="truncate">{name}</span>
    </span>
  );
}

/** « Détails » in the "…" menu of an answer: who wrote it, how the model read the
 * conversation, then how it wrote. */
export default function AnswerDetails({ message }: { message: Message }) {
  const { t } = useTranslation("chat");
  const persona = answerPersona(message.metadata);
  return (
    <div className="space-y-1 text-xs text-fg-muted">
      <p className="font-medium text-fg">{t("details.title")}</p>
      {persona && (
        <Row label={t("details.persona")}>
          <PersonaName persona={persona} />
        </Row>
      )}
      {message.model && (
        <>
          <Row label={t("details.model")}>{message.model}</Row>
          <Row label={t("details.provider")}>{message.provider_name ?? t("model.deleted_provider")}</Row>
        </>
      )}
      {[...readingStats(message), ...writingStats(message)].map((stat) => (
        <Row key={stat.label} label={stat.label}>
          {stat.text}
        </Row>
      ))}
    </div>
  );
}
