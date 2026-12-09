import { useTranslation } from "react-i18next";
import { useEffect, useRef } from "react";
import { useEffectiveTheme } from "../theme/useEffectiveTheme.ts";
import type { ChartData } from "./cardData.ts";
import { chartCardConfig } from "./chartConfig.ts";

/** A chart card (step 39a): Chart.js (the project's own copy, step 36), loaded when the first
 * chart is shown; its data also as a table for screen readers. */
export default function ChartCard({ data }: { data: ChartData }) {
  const { t } = useTranslation("chat");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mode = useEffectiveTheme();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !canvas.getContext?.("2d")) return; // no canvas (tests): the table remains
    let chart: { destroy: () => void } | null = null;
    let current = true;
    void import("chart.js/auto").then(({ default: Chart }) => {
      if (current) chart = new Chart(canvas, chartCardConfig(data, mode));
    });
    return () => {
      current = false;
      chart?.destroy();
    };
  }, [data, mode]);

  const scatter = data.type === "scatter";
  return (
    <div>
      <div className="relative h-72">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={t("card.chart_label", { title: data.title })}
        />
      </div>
      <table className="sr-only">
        <caption>{t("card.chart_data")}</caption>
        <thead>
          <tr>
            <th scope="col">{scatter ? "x, y" : (data.x_label ?? "")}</th>
            {data.series.map((series) => (
              <th key={series.name} scope="col">
                {series.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {scatter
            ? data.series.flatMap((series) =>
                (series.points ?? []).map((point, i) => (
                  <tr key={`${series.name}-${i}`}>
                    <th scope="row">{series.name}</th>
                    <td>{`${point.x}, ${point.y}`}</td>
                  </tr>
                )),
              )
            : (data.labels ?? []).map((label, i) => (
                <tr key={label + i}>
                  <th scope="row">{label}</th>
                  {data.series.map((series) => (
                    <td key={series.name}>{series.values?.[i]}</td>
                  ))}
                </tr>
              ))}
        </tbody>
      </table>
    </div>
  );
}
