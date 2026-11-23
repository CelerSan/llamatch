import { formatDate, formatNumber } from "../../i18n/format.ts";

import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type AvailableModel, estimateVideo } from "../../api/chat.ts";
import { measureVideoCost } from "../../api/modelSettings.ts";
import Button from "../../components/ui/Button.tsx";
import { useToast } from "../../components/ui/toastContext.ts";

const number = { format: (value: number) => formatNumber(value) };

/** Administration > Modèles: what a video costs this model, measured on its server with test
 * videos (step 29f). Measured again whenever the server's settings change. */
export default function VideoCostPanel({ model }: { model: AvailableModel }) {
  const { t } = useTranslation("admin");
  const queryClient = useQueryClient();
  const notify = useToast();
  const cost = model.video_cost ?? null;
  const measure = useMutation({
    mutationFn: () => measureVideoCost(model.provider_id, model.model_id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["models"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "library"] });
      notify({ title: t("video_cost.measured", { model: model.model_id }), tone: "success" });
    },
    onError: (error: Error) =>
      notify({ title: t("video_cost.failed"), description: error.message, tone: "error" }),
  });
  const example = (width: number, height: number) =>
    cost ? number.format(estimateVideo(cost, { duration: 10, width, height }) ?? 0) : "";

  return (
    <section className="space-y-2 rounded-lg bg-surface-muted p-3" aria-label={t("video_cost.label")}>
      <p className="text-sm font-medium">{t("video_cost.title")}</p>
      {cost ? (
        <div className="space-y-1 text-sm text-fg-muted">
          <p>{t("video_cost.measured_on", { date: formatDate(cost.measured_at, { dateStyle: "long", timeStyle: "short" }) })}</p>
          <p>
            {t("video_cost.example", { tokens480: example(854, 480), tokens720: example(1280, 720) })}
            {cost.max_tokens
              ? t("video_cost.cap", { tokens: number.format(cost.max_tokens) })
              : t("video_cost.no_cap")}
          </p>
        </div>
      ) : (
        <p className="text-sm text-fg-muted">
          {t("video_cost.not_measured")}
        </p>
      )}
      <p className="text-xs text-fg-muted">
        {t("video_cost.explain")}
      </p>
      <Button
        type="button"
        variant="secondary"
        loading={measure.isPending}
        onClick={() => measure.mutate()}
      >
        {measure.isPending ? t("video_cost.measuring") : cost ? t("video_cost.again") : t("video_cost.measure")}
      </Button>
    </section>
  );
}
