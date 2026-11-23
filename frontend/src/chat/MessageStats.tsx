import { Clock, Coins, Gauge } from "lucide-react";
import { cn } from "../components/ui/cn.ts";
import type { Stat } from "./messageStats.ts";

const ICONS = { tokens: Coins, time: Clock, speed: Gauge };

/** A discreet line of figures: tokens, duration, speed. */
export default function MessageStats({ stats, className }: { stats: Stat[]; className?: string }) {
  if (stats.length === 0) return null;
  return (
    <ul className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-muted", className)}>
      {stats.map((stat) => {
        const Icon = ICONS[stat.kind];
        return (
          <li key={stat.kind} className="inline-flex items-center gap-1.5" title={stat.label}>
            <Icon size={13} aria-hidden />
            <span className="sr-only">{stat.label} : </span>
            {stat.text}
          </li>
        );
      })}
    </ul>
  );
}
