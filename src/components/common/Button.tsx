import type { ButtonHTMLAttributes, ReactNode } from "react";
type Props = ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode; variant?: "primary" | "secondary" | "ghost" };
export default function Button({ children, variant = "primary", className = "", ...props }: Props) {
  return <button className={`cv-button cv-button--${variant} ${className}`} {...props}>{children}</button>;
}