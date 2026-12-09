import type { ChartConfiguration } from "chart.js";
import { chartColors, type FrameMode } from "../artifacts/frameTheme.ts";
import type { ChartData } from "./cardData.ts";

/** The Chart.js configuration of a chart card (step 39a): Llamatch's palette, one dataset per
 * series, one bar (or point) per value. Only data from the card: no option of the model. */
export function chartCardConfig(
  data: ChartData,
  mode: FrameMode,
): ChartConfiguration {
  const c = chartColors(mode);
  const scatter = data.type === "scatter";
  const axis = (title?: string) => ({
    grid: { color: c.border },
    ticks: { color: c.muted },
    ...(title ? { title: { display: true, text: title, color: c.fg } } : {}),
  });
  return {
    type: data.type,
    data: {
      labels: scatter ? undefined : (data.labels ?? []),
      datasets: data.series.map((series, i) => ({
        label: series.name,
        data: scatter ? (series.points ?? []) : (series.values ?? []),
        borderColor: c.series[i % c.series.length],
        backgroundColor:
          data.type === "line"
            ? c.soft[i % c.soft.length]
            : c.series[i % c.series.length],
      })),
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: { display: data.series.length > 1, labels: { color: c.fg } },
      },
      scales: { x: axis(data.x_label), y: axis(data.y_label) },
    },
  } as ChartConfiguration;
}
