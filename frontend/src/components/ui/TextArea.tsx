import { type ReactNode, type TextareaHTMLAttributes, useId } from "react";
import { cn } from "./cn.ts";
import FieldFrame from "./FieldFrame.tsx";
import { fieldClass } from "./fieldStyles.ts";

type TextAreaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  ref?: React.Ref<HTMLTextAreaElement>;
};

export default function TextArea({ label, hint, error, id, className, ...props }: TextAreaProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <FieldFrame id={fieldId} label={label} hint={hint} error={error}>
      <textarea
        id={fieldId}
        rows={4}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${fieldId}-message` : undefined}
        className={cn(fieldClass, "min-h-20 py-2 leading-relaxed", className)}
        {...props}
      />
    </FieldFrame>
  );
}
