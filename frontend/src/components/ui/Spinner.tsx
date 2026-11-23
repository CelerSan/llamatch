import { useTranslation } from "react-i18next";
import { useEffect, useRef } from "react";
import { cn } from "./cn.ts";
import { BLOBS, blobFrame, blobPath } from "./blobIndicator.ts";

type SpinnerProps = {
  size?: number;
  /** Text read by screen readers; null when the context already says it (e.g. a button). */
  label?: string | null;
  /** Blob on a soft circle; `size` is the circle. */
  contained?: boolean;
  className?: string;
};

function prefersReducedMotion() {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Loading indicator: a soft blob that turns and changes its number of petals (see
 * blobIndicator.ts). Still when the system asks for less motion. */
export default function Spinner({
  size = 24,
  label,
  contained = false,
  className,
}: SpinnerProps) {
  const { t } = useTranslation();
  const groupRef = useRef<SVGGElement>(null);
  const pathRef = useRef<SVGPathElement>(null);

  useEffect(() => {
    const group = groupRef.current;
    const path = pathRef.current;
    if (!group || !path) return;
    if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") return;
    const start = performance.now();
    let frame = 0;
    const draw = (now: number) => {
      const { d, transform } = blobFrame(now - start);
      path.setAttribute("d", d);
      group.setAttribute("transform", transform);
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  // Contained: the blob takes 38/56 of the circle.
  const shapeSize = contained ? Math.round((size * 38) / 56) : size;
  const svg = (
    <svg
      aria-hidden
      width={shapeSize}
      height={shapeSize}
      viewBox="-1.2 -1.2 2.4 2.4"
      className="shrink-0 overflow-visible"
      data-testid="loading-indicator"
    >
      <g ref={groupRef}>
        <path ref={pathRef} fill="currentColor" d={blobPath(BLOBS.trefoil)} />
      </g>
    </svg>
  );
  const icon = contained ? (
    <span
      className={cn(
        "inline-grid shrink-0 place-items-center rounded-full bg-accent-soft text-accent",
        className,
      )}
      style={{ width: size, height: size }}
    >
      {svg}
    </span>
  ) : (
    <span className={cn("inline-flex shrink-0 text-current", className)}>{svg}</span>
  );
  if (label === null) return icon;
  return (
    <span role="status" className="inline-flex items-center">
      {icon}
      <span className="sr-only">{label ?? t("loading")}</span>
    </span>
  );
}
