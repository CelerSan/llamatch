import type { TFunction } from "i18next";
import type { FrameLabels } from "../artifacts/frameDocument.ts";

/** Texts shown inside an artifact's document, in the user's language (frame and export). */
export function frameLabels(t: TFunction<"chat">): FrameLabels {
  return {
    invalidDiagram: t("artifact.invalid_diagram"),
    invalidChart: t("artifact.invalid_chart"),
    notJson: t("artifact.not_json"),
    chartShape: t("artifact.chart_shape"),
    invalidComponent: t("artifact.invalid_component"),
    noComponent: t("artifact.no_component"),
    runtimeError: t("artifact.runtime_error"),
    unknownModule: t("artifact.unknown_module", { module: "{module}" }),
    invalidApp: t("artifact.invalid_app"),
    appJson: t("artifact.not_json"),
    appShape: t("artifact.app_shape"),
    appIndex: t("artifact.app_index"),
  };
}
