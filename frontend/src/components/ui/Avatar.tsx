import { Avatar as AvatarPrimitive } from "radix-ui";
import { initials } from "./avatarInitials.ts";
import { cn } from "./cn.ts";

type AvatarProps = {
  /** Person's name: its initials are shown when there is no picture. */
  name: string;
  src?: string;
  size?: number;
  className?: string;
};

export default function Avatar({ name, src, size = 32, className }: AvatarProps) {
  return (
    <AvatarPrimitive.Root
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-accent-soft select-none",
        className,
      )}
      style={{ width: size, height: size }}
    >
      {src && <AvatarPrimitive.Image src={src} alt={name} className="size-full object-cover" />}
      <AvatarPrimitive.Fallback
        className="font-semibold text-accent-strong"
        style={{ fontSize: Math.round(size * 0.4) }}
        aria-label={name}
        role="img"
      >
        {initials(name)}
      </AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  );
}
