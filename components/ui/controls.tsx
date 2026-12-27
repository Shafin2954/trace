"use client";

import { useId } from "react";
import { cn } from "@/lib/cn";

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  look?: "plain" | "line" | "primary";
  icon?: boolean;
  /** Unavailable for now. Stays focusable, so keyboard focus isn't lost when it changes. */
  off?: boolean;
};

export function Button({ look = "plain", icon, off, className, onClick, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      {...props}
      aria-disabled={off || undefined}
      onClick={off ? undefined : onClick}
      className={cn("btn", look === "line" && "btn-line", look === "primary" && "btn-primary", icon && "btn-icon", className)}
    />
  );
}

type Option<T extends string> = { value: T; label: string; icon?: React.ReactNode };

/** One choice out of a few: real radio buttons, so arrow keys and screen readers work as expected. */
export function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
  look = "tabs",
  className,
}: {
  label: string;
  options: Option<T>[];
  value: T;
  onChange: (v: T) => void;
  look?: "tabs" | "boxes";
  className?: string;
}) {
  const name = useId();
  return (
    <fieldset className={cn("min-w-0", className)}>
      <legend className={look === "tabs" ? "sr-only" : "mb-1 text-[0.8125rem] font-medium text-ink-2"}>{label}</legend>
      <div className={cn("flex", look === "boxes" && "gap-1")}>
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              "relative flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 px-3 text-sm @max-xs/sheet:px-1 font-semibold whitespace-nowrap",
              "has-[:focus-visible]:outline-3 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-course",
              look === "tabs"
                ? "min-h-[3.25rem] text-ink-2 hover:text-ink has-[:checked]:text-ink after:absolute after:inset-x-2 after:bottom-0 after:h-1 has-[:checked]:after:bg-course forced-colors:has-[:checked]:after:bg-[Highlight]"
                : "rounded-control text-ink shadow-[inset_0_0_0_1px_var(--edge)] hover:bg-well has-[:checked]:bg-tint has-[:checked]:shadow-[inset_0_0_0_2px_var(--course)] forced-colors:border forced-colors:has-[:checked]:border-4",
            )}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              className="absolute inset-0 cursor-pointer appearance-none opacity-0"
            />
            {o.icon}
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Closes the popover that contains the element. */
export function closePopover(el: Element) {
  el.closest<HTMLElement>("[popover]")?.hidePopover();
}
