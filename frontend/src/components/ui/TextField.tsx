import { type InputHTMLAttributes, type ReactNode, useId } from "react";
import { cn } from "./cn.ts";
import FieldFrame from "./FieldFrame.tsx";
import { fieldClass } from "./fieldStyles.ts";

type TextFieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  ref?: React.Ref<HTMLInputElement>;
};

export default function TextField({ label, hint, error, id, className, ...props }: TextFieldProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <FieldFrame id={fieldId} label={label} hint={hint} error={error}>
      <input
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${fieldId}-message` : undefined}
        className={cn(fieldClass, "h-10 max-md:h-11", className)}
        {...props}
      />
    </FieldFrame>
  );
}
