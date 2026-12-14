import { NavLink } from "@/components/ui/navigation";
import type { ReactNode } from "react";
import { buttonClasses, type ButtonVariant } from "@/components/ui/Button";
import { cx } from "@/components/ui/cx";

type Variant = Extract<ButtonVariant, "primary" | "secondary" | "ghost">;

/**
 * Primary site call-to-action. Uses next/link for internal anchor navigation
 * (e.g. "#contact"). Pass an absolute/mailto href only for external destinations.
 * The look comes from the shared buttonClasses() (components/ui/Button.tsx).
 */
export function CtaButton({
  href,
  children,
  variant = "primary",
  className,
}: {
  href: string;
  children: ReactNode;
  variant?: Variant;
  className?: string;
}) {
  return (
    <NavLink href={href} className={cx(buttonClasses({ variant, size: "lg" }), className)}>
      {children}
    </NavLink>
  );
}
