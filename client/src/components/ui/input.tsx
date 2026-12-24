import * as React from "react";
import { cn } from "@/lib/cn";

/**
 * What the browser may offer from what was typed before (APP-02, 23/12/2026).
 *
 * A browser remembers a value under the field's `name`, or its `id` when it has
 * no name. `<Field>` gives its control an id made for that one render, so the
 * same id is a commodity on one form and a bank reference on the next, and the
 * list that dropped open under a field was old values of other fields. In a
 * shared office it was also other people's.
 *
 * So a field offers nothing unless it holds what somebody does type again:
 *
 *   type="email" | "tel"   offered, and remembered as an email or a phone
 *   type="password"        left to the browser and the password manager
 *   a contact's name       says so itself: autoComplete="on" name="contact_name"
 *
 * An `autoComplete` passed in always wins.
 */
const REMEMBERED_AS: Record<string, string> = { email: "email", tel: "phone" };

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, type, name, autoComplete, ...props }, ref) => {
  const kept = type === "password" || (type !== undefined && type in REMEMBERED_AS);
  return (
    <input
      ref={ref}
      type={type}
      name={name ?? (autoComplete === undefined && type ? REMEMBERED_AS[type] : undefined)}
      autoComplete={autoComplete ?? (kept ? undefined : "off")}
      className={cn(
        "flex h-10 w-full rounded-[10px] border border-input bg-background px-3 py-2 text-[13px]",
        "placeholder:text-muted-foreground",
        "transition-colors focus-visible:border-[color-mix(in_srgb,var(--primary)_50%,transparent)] focus-visible:outline-none",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
});
Input.displayName = "Input";
