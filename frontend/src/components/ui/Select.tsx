import { ChevronDown } from "lucide-react";
import { type ReactNode, type SelectHTMLAttributes, useId } from "react";
import { cn } from "./cn.ts";
import FieldFrame from "./FieldFrame.tsx";
import { fieldClass } from "./fieldStyles.ts";

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  ref?: React.Ref<HTMLSelectElement>;
};

/** A native select (best keyboard and screen reader support), styled like the other fields.
 * Options are passed as <option> children. */
export default function Select({ label, hint, error, id, className, children, ...props }: SelectProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <FieldFrame id={fieldId} label={label} hint={hint} error={error}>
      <div className="relative">
        <select
          id={fieldId}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? `${fieldId}-message` : undefined}
          className={cn(fieldClass, "h-10 max-md:h-11 appearance-none pr-9", className)}
          {...props}
        >
          {children}
        </select>
        <ChevronDown
          aria-hidden
          size={16}
          className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-fg-muted"
        />
      </div>
    </FieldFrame>
  );
}
