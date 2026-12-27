import { useEffect, useState } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { Menu, X } from "lucide-react";
import { cn } from "~/lib/format";
import { site } from "~/lib/site";
import { AccessLink, useGate } from "./Access";
import { Logo } from "./Logo";

const links = [
  { to: "/skills", label: "Catalog" },
  { to: "/skills?price=free", label: "Free skills" },
  { to: "/recover", label: "My purchases" },
];

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  const { pathname, search } = useLocation();
  const isActive = (to: string) => (to.includes("?") ? pathname + search === to : pathname === to && !search.includes("price=free"));
  return (
    <header data-scrolled={scrolled} className={cn("site-header sticky top-0 z-40 border-b backdrop-blur-md", scrolled ? "border-rule bg-desk/90" : "border-transparent bg-desk")}>
      <div className="wrap flex h-16 items-center justify-between gap-6">
        <Logo />
        <nav aria-label="Main" className="hidden items-center gap-1 md:ml-auto md:flex">
          {links.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              viewTransition
              className={cn(
                "flex min-h-11 items-center rounded-lg px-3.5 text-[0.95rem] font-medium transition-colors",
                isActive(l.to) ? "text-ink underline decoration-2 underline-offset-[6px]" : "text-graphite hover:text-ink",
              )}
            >
              {l.label}
            </NavLink>
          ))}
        </nav>
        <div className="flex items-center gap-2">
        <AccessLink />
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="grid size-11 place-items-center rounded-lg md:hidden"
          aria-expanded={open}
          aria-controls="mobile-nav"
          aria-label={open ? "Close menu" : "Open menu"}
        >
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
        </div>
      </div>
      {open && (
        <nav id="mobile-nav" aria-label="Main" className="wrap border-t border-rule pb-3 md:hidden">
          {links.map((l) => (
            <Link key={l.to} to={l.to} viewTransition onClick={() => setOpen(false)} className="flex min-h-12 items-center border-b border-rule text-lg font-medium last:border-0">
              {l.label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  );
}

export function SiteFooter() {
  const gate = useGate();
  return (
    <footer className="mt-28 bg-ink text-[#d9dcea]">
      <div className="wrap grid gap-10 py-14 md:grid-cols-[2fr_1fr_1fr_1fr]">
        <div>
          <p className="font-display text-2xl font-bold text-white">{site.name}</p>
          <p className="mt-3 max-w-sm text-[0.95rem] leading-relaxed">{site.description}</p>
          {gate && (
            <a href={gate.channel.url} target="_blank" rel="noopener" className="mt-4 inline-flex min-h-11 items-center font-semibold text-white underline underline-offset-4">
              {gate.channel.name} on YouTube
            </a>
          )}
        </div>
        <FooterCol title="Shop" links={[["Catalog", "/skills"], ["Free skills", "/skills?price=free"], ["Paid skills", "/skills?price=paid"]]} />
        <FooterCol title="Help" links={[["Find my purchases", "/recover"], ["How buying works", "/#how"], ["Questions", "/#questions"]]} />
        <FooterCol title="Legal" links={[["Terms of sale", "/terms"], ["Privacy policy", "/privacy"], ["Refund policy", "/refunds"]]} />
      </div>
      <div className="wrap border-t border-white/15 py-6 text-sm text-[#b3b8cc]">
        <p>
          © {new Date().getUTCFullYear()} {site.name}. An independent store, not affiliated with Anthropic. Claude is a
          trademark of Anthropic, PBC.
        </p>
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <p className="font-semibold text-white">{title}</p>
      <ul className="mt-3 space-y-1">
        {links.map(([label, href]) => (
          <li key={href}>
            <Link to={href} className="inline-flex min-h-10 items-center text-[0.95rem] hover:text-white hover:underline">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
