import { Link } from "react-router";
import { site } from "~/lib/site";

/** A manila folder with a T cut into its face. Keep in step with public/favicon.svg. */
export function LogoMark({ className = "size-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#1b1f3b" />
      <path d="M10 18a4 4 0 0 1 4-4h13l5 6h18a4 4 0 0 1 4 4v23a4 4 0 0 1-4 4H14a4 4 0 0 1-4-4z" fill="#e7c97e" />
      <path d="M21 27h22v6h-8v13h-6V33h-8z" fill="#1b1f3b" />
    </svg>
  );
}

export function Logo({ to = "/" }: { to?: string }) {
  return (
    <Link to={to} className="flex min-h-11 items-center gap-2.5 rounded-md">
      <LogoMark />
      <span className="font-display text-xl font-bold tracking-[-0.03em]">{site.name}</span>
    </Link>
  );
}
