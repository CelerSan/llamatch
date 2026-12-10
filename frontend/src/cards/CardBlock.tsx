import { useTranslation } from "react-i18next";
import {
  ChartColumn,
  ChefHat,
  Copy,
  Columns3,
  ListChecks,
  ListOrdered,
  Mail,
  TriangleAlert,
} from "lucide-react";
import { lazy, Suspense, useState } from "react";
import IconButton from "../components/ui/IconButton.tsx";
import Spinner from "../components/ui/Spinner.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import { type Card, cardAsText } from "./cardData.ts";
import ComparisonCard from "./ComparisonCard.tsx";
import EmailCard from "./EmailCard.tsx";
import QuizCard from "./QuizCard.tsx";
import RecipeCard from "./RecipeCard.tsx";
import StepsCard from "./StepsCard.tsx";

// Chart.js is loaded only with the first chart card.
const ChartCard = lazy(() => import("./ChartCard.tsx"));

const ICONS = {
  quiz: ListChecks,
  recipe: ChefHat,
  chart: ChartColumn,
  comparison: Columns3,
  email: Mail,
  steps: ListOrdered,
};

/** A structured card in the answer (step 39a): its title, « Copier en texte », and the
 * component made for its kind. */
export default function CardBlock({
  card,
  raw = "",
}: {
  card: Card | null;
  /** Its JSON as written in the answer (a « steps » card finds its kept boxes with it). */
  raw?: string;
}) {
  const { t, i18n } = useTranslation("chat");
  const notify = useToast();
  const [servings, setServings] = useState(
    card?.kind === "recipe" ? card.data.servings : 0,
  );
  if (!card)
    return (
      <p
        role="alert"
        className="my-3 flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger"
      >
        <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0" />
        {t("card.unreadable")}
      </p>
    );
  const Icon = ICONS[card.kind];
  async function copy() {
    try {
      await navigator.clipboard.writeText(
        cardAsText(
          card!,
          t,
          i18n.language,
          card!.kind === "recipe" ? servings : undefined,
        ),
      );
      notify({ title: t("actions.copied_clipboard"), tone: "success" });
    } catch {
      notify({ title: t("actions.copy_failed"), tone: "error" });
    }
  }
  return (
    <section
      aria-label={t(`card.kinds.${card.kind}`) + " : " + card.data.title}
      className="my-3 rounded-xl border border-border bg-surface p-4"
    >
      <header className="mb-3 flex items-start gap-2">
        <Icon size={18} aria-hidden className="mt-0.5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <h3 className="font-medium text-fg">{card.data.title}</h3>
          <p className="text-xs text-fg-muted">
            {t(`card.kinds.${card.kind}`)}
          </p>
        </div>
        <IconButton
          size="sm"
          label={t("card.copy_text")}
          icon={<Copy size={16} aria-hidden />}
          onClick={() => void copy()}
        />
      </header>
      {card.kind === "quiz" && <QuizCard data={card.data} />}
      {card.kind === "comparison" && <ComparisonCard data={card.data} />}
      {card.kind === "email" && <EmailCard data={card.data} />}
      {card.kind === "steps" && <StepsCard data={card.data} raw={raw} />}
      {card.kind === "recipe" && (
        <RecipeCard
          data={card.data}
          servings={servings}
          onServings={setServings}
        />
      )}
      {card.kind === "chart" && (
        <Suspense fallback={<Spinner size={20} />}>
          <ChartCard data={card.data} />
        </Suspense>
      )}
    </section>
  );
}
