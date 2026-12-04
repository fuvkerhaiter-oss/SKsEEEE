import { Link } from "react-router";
import { site } from "~/lib/site";

export function LogoMark({ className = "size-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#1b1f3b" />
      <path d="M14 20a3 3 0 0 1 3-3h11l4 5h15a3 3 0 0 1 3 3v19a3 3 0 0 1-3 3H17a3 3 0 0 1-3-3z" fill="#e7c97e" />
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
