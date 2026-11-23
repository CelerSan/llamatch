import { cn } from "./ui/cn.ts";
import { LLAMA_PATH } from "./logoPath.ts";

type LogoProps = {
  /** Height of the mark in pixels. */
  size?: number;
  /** Show the name next to the mark. */
  withName?: boolean;
  className?: string;
};

/** Llamatch logo: the llama on an accent tile (colours follow the theme), and the name. */
export default function Logo({ size = 28, withName = true, className }: LogoProps) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        role="img"
        aria-label={withName ? undefined : "Llamatch"}
        aria-hidden={withName ? true : undefined}
      >
        <rect width="32" height="32" rx="8" fill="var(--ll-accent)" />
        <path fill="var(--ll-accent-fg)" fillRule="evenodd" d={LLAMA_PATH} />
      </svg>
      {withName && (
        <span
          className="font-semibold tracking-tight text-fg"
          style={{ fontSize: Math.round(size * 0.68) }}
        >
          Llamatch
        </span>
      )}
    </span>
  );
}
