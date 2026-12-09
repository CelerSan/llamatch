import { useTranslation } from "react-i18next";
import { Minus, Plus } from "lucide-react";
import IconButton from "../components/ui/IconButton.tsx";
import { type RecipeData, scaledQuantity } from "./cardData.ts";
import StepTimer from "./StepTimer.tsx";

/** A recipe card (step 39a): servings that recompute the quantities, steps with a timer. */
export default function RecipeCard({
  data,
  servings,
  onServings,
}: {
  data: RecipeData;
  servings: number;
  onServings: (servings: number) => void;
}) {
  const { t, i18n } = useTranslation("chat");
  const number = new Intl.NumberFormat(i18n.language);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <IconButton
          size="sm"
          label={t("card.servings_less")}
          icon={<Minus size={16} aria-hidden />}
          disabled={servings <= 1}
          onClick={() => onServings(servings - 1)}
        />
        <span
          aria-live="polite"
          className="min-w-24 text-center text-sm font-medium text-fg"
        >
          {t("card.servings", { count: servings })}
        </span>
        <IconButton
          size="sm"
          label={t("card.servings_more")}
          icon={<Plus size={16} aria-hidden />}
          disabled={servings >= 100}
          onClick={() => onServings(servings + 1)}
        />
      </div>
      <section>
        <h4 className="mb-1 text-sm font-medium text-fg">
          {t("card.ingredients")}
        </h4>
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-fg">
          {data.ingredients.map((item, i) => (
            <li key={i}>
              {item.quantity !== undefined && (
                <span className="font-medium tabular-nums">
                  {number.format(
                    scaledQuantity(item.quantity, data.servings, servings),
                  )}
                  {item.unit ? ` ${item.unit}` : ""}{" "}
                </span>
              )}
              {item.name}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h4 className="mb-1 text-sm font-medium text-fg">{t("card.steps")}</h4>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-fg">
          {data.steps.map((step, i) => (
            <li key={i}>
              <p>{step.text}</p>
              {step.minutes ? <StepTimer minutes={step.minutes} /> : null}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
