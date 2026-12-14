import { useMemo } from "react";
import { barY, defineChart, group } from "@tanstack/charts";
import { crosshair } from "@tanstack/charts/crosshair";
import { Chart } from "@tanstack/charts/react";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scaleBand } from "@tanstack/charts/scales/band";
import { tooltip } from "@tanstack/charts/tooltip";
import { cn } from "@/lib/utils";

type TrendPoint = { date: string; logins: number; signups: number };

type SignupTrendChartProps = {
  data: TrendPoint[];
  height?: number;
  className?: string;
  ariaLabel?: string;
  emptyMessage?: string;
};

function formatAxisDate(rawDate: string): string {
  const date = new Date(`${rawDate}T00:00:00`);
  return Number.isNaN(date.getTime()) ? rawDate.slice(-2) : String(date.getDate());
}

export function SignupTrendChart({
  data,
  height = 260,
  className,
  ariaLabel = "Daily logins and signups",
  emptyMessage = "No activity recorded for this month.",
}: SignupTrendChartProps) {
  const points = useMemo(() => data.flatMap((item) => {
    const date = formatAxisDate(item.date.slice(0, 10));
    return [
      { date, series: "Logins", count: Number(item.logins) || 0 },
      { date, series: "Signups", count: Number(item.signups) || 0 },
    ];
  }), [data]);

  const chartDefinition = useMemo(() => defineChart({
    marks: [
      barY(points, {
        x: "date",
        y: "count",
        z: "series",
        layout: group({ padding: 0.14 }),
        fill: (datum) => datum.series === "Logins" ? "#0f766e" : "#d97706",
        radius: { end: 4 },
        maxThickness: 18,
      }),
      crosshair({
        x: { stroke: "#94a3b8", strokeWidth: 1, strokeDasharray: "3 4" },
      }),
    ],
    scales: {
      x: { scale: () => scaleBand<string>().padding(0.22), axis: { label: "Day of month" } },
      y: { scale: scaleLinear, nice: true, grid: true, axis: { label: "Users" } },
    },
    focus: "nearest-x",
    maxFocusDistance: Number.POSITIVE_INFINITY,
    tooltip: {
      use: tooltip,
      className: "mk-users-chart-tooltip",
      content: (focusedPoints) => {
        const first = focusedPoints[0];
        if (!first) return { rows: [] };
        const day = String(first.xValue ?? "");
        const matching = points.filter((point) => point.date === day);
        return {
          title: `Day ${day}`,
          rows: matching.map((point) => ({
            label: point.series,
            value: String(point.count),
            color: point.series === "Logins" ? "#0f766e" : "#d97706",
            active: true,
          })),
        };
      },
    },
    svgAnimation: true,
  }), [points]);

  const total = points.reduce((sum, point) => sum + point.count, 0);
  if (points.length === 0 || total === 0) {
    return <div className={cn("flex items-center justify-center text-sm text-muted-foreground", className)} style={{ height }}>{emptyMessage}</div>;
  }

  return (
    <div className={cn("mk-users-monthly-chart w-full", className)} style={{ height }}>
      <Chart
        definition={chartDefinition}
        height={height}
        className="h-full w-full"
        ariaLabel={ariaLabel}
        ariaDescription="Grouped bar chart of daily logins and signups. Hover over a day to compare both counts."
      />
      <div className="mt-2 flex items-center justify-center gap-5 text-xs text-muted-foreground" aria-hidden="true">
        <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-teal-700" />Logins</span>
        <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-amber-600" />Signups</span>
      </div>
    </div>
  );
}
