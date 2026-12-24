/**
 * Select, with its label, hint and error: what a form uses. The control and the
 * list it opens are `select.tsx`; the frame around it is `field.tsx`'s.
 */
import { cn } from "@/lib/cn";
import { INVALID, Shell, useAutoId, type FieldShellProps } from "./field";
import { Select as Control, type SelectOption, type SelectProps } from "./select";

export function Select({
  label,
  hint,
  error,
  options,
  className,
  containerClassName,
  id: providedId,
  required,
  ...props
}: FieldShellProps &
  Omit<SelectProps, "children" | "options"> & {
    options: SelectOption[];
    containerClassName?: string;
  }) {
  const id = useAutoId(providedId);
  return (
    <Shell
      id={id}
      label={label}
      hint={hint}
      error={error}
      required={required}
      className={containerClassName}
    >
      <Control
        id={id}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={
          error ? `${id}-error` : hint ? `${id}-hint` : undefined
        }
        options={options}
        className={cn(INVALID, className)}
        {...props}
      />
    </Shell>
  );
}
