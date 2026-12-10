import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { saveStepChecks } from "../api/chat.ts";
import { cn } from "../components/ui/cn.ts";
import { useToast } from "../components/ui/toastContext.ts";
import { useAnswerCards } from "./answerCards.ts";
import type { StepsData } from "./cardData.ts";

/** A steps card (step 39b): a numbered list whose boxes are kept with the answer. */
export default function StepsCard({ data, raw }: { data: StepsData; raw: string }) {
  const { t } = useTranslation("chat");
  const notify = useToast();
  const queryClient = useQueryClient();
  const answer = useAnswerCards();
  const index = answer ? answer.cards.indexOf(raw) : -1;
  const kept = index >= 0 ? answer?.checks[String(index)] : undefined;
  const [checked, setChecked] = useState<boolean[]>(() =>
    data.steps.map((_, i) => kept?.length === data.steps.length && kept[i]),
  );
  const done = checked.filter(Boolean).length;

  function toggle(i: number) {
    const next = checked.map((value, j) => (j === i ? !value : value));
    setChecked(next);
    if (!answer || answer.messageId <= 0 || index < 0) return; // not saved yet: kept here only
    saveStepChecks(answer.messageId, index, next)
      .then(() =>
        queryClient.invalidateQueries({
          predicate: (query) => query.queryKey[0] === "conversations" && query.queryKey.length === 2,
        }),
      )
      .catch(() => notify({ title: t("card.steps_save_failed"), tone: "error" }));
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-fg-muted" aria-live="polite">
        {t("card.steps_done", { done, total: data.steps.length })}
      </p>
      <ol className="flex flex-col gap-2">
        {data.steps.map((step, i) => (
          <li key={i}>
            <label className="flex cursor-pointer items-start gap-3 rounded-lg p-2 hover:bg-surface-hover">
              <input
                type="checkbox"
                checked={checked[i]}
                onChange={() => toggle(i)}
                className="mt-1 size-4 shrink-0 accent-accent"
              />
              <span className="min-w-0">
                <span className={cn("block text-sm font-medium text-fg", checked[i] && "text-fg-muted line-through")}>
                  {i + 1}. {step.title}
                </span>
                {step.text && <span className="block text-sm text-fg-muted">{step.text}</span>}
              </span>
            </label>
          </li>
        ))}
      </ol>
    </div>
  );
}
