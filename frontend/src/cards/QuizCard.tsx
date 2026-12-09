import { useTranslation } from "react-i18next";
import { Check, RotateCcw, X } from "lucide-react";
import { useState } from "react";
import Button from "../components/ui/Button.tsx";
import { cn } from "../components/ui/cn.ts";
import type { QuizData } from "./cardData.ts";

/** A quiz card (step 39a): one question at a time, the answer and its explanation, the score. */
export default function QuizCard({ data }: { data: QuizData }) {
  const { t } = useTranslation("chat");
  const [index, setIndex] = useState(0);
  const [chosen, setChosen] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const [finished, setFinished] = useState(false);
  const total = data.questions.length;
  const question = data.questions[index];

  function choose(option: string) {
    if (chosen !== null) return;
    setChosen(option);
    if (option === question.correct) setScore((s) => s + 1);
  }

  function next() {
    if (index + 1 >= total) setFinished(true);
    else {
      setIndex(index + 1);
      setChosen(null);
    }
  }

  function restart() {
    setIndex(0);
    setChosen(null);
    setScore(0);
    setFinished(false);
  }

  if (finished)
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="status" className="text-lg font-medium text-fg">
          {t("card.quiz_score", { score, total })}
        </p>
        <Button
          variant="secondary"
          size="sm"
          icon={<RotateCcw size={16} aria-hidden />}
          onClick={restart}
        >
          {t("card.quiz_restart")}
        </Button>
      </div>
    );

  const right = chosen !== null && chosen === question.correct;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-fg-muted">
        {t("card.quiz_progress", { current: index + 1, total })}
      </p>
      <p className="font-medium text-fg">{question.question}</p>
      <div
        role="group"
        aria-label={question.question}
        className="flex flex-col gap-2"
      >
        {question.options.map((option) => {
          const isCorrect = chosen !== null && option === question.correct;
          const isWrong = chosen === option && option !== question.correct;
          return (
            <button
              key={option}
              type="button"
              onClick={() => choose(option)}
              disabled={chosen !== null}
              aria-pressed={chosen === option}
              className={cn(
                "flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm text-fg transition-colors",
                chosen === null && "border-border hover:bg-surface-hover",
                isCorrect && "border-success bg-success-soft",
                isWrong && "border-danger bg-danger-soft",
                chosen !== null &&
                  !isCorrect &&
                  !isWrong &&
                  "border-border opacity-60",
              )}
            >
              <span>{option}</span>
              {isCorrect && (
                <Check
                  size={16}
                  aria-hidden
                  className="shrink-0 text-success"
                />
              )}
              {isWrong && (
                <X size={16} aria-hidden className="shrink-0 text-danger" />
              )}
            </button>
          );
        })}
      </div>
      {chosen !== null && (
        <div role="status" className="flex flex-col gap-1 text-sm">
          <p
            className={cn(
              "font-medium",
              right ? "text-success" : "text-danger",
            )}
          >
            {right
              ? t("card.quiz_right")
              : t("card.quiz_wrong", { answer: question.correct })}
          </p>
          {question.explanation && (
            <p className="text-fg-muted">{question.explanation}</p>
          )}
        </div>
      )}
      {chosen !== null && (
        <div>
          <Button size="sm" onClick={next}>
            {index + 1 >= total
              ? t("card.quiz_see_score")
              : t("card.quiz_next")}
          </Button>
        </div>
      )}
    </div>
  );
}
