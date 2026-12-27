import { useEffect, useId, useRef, useState } from "react";
import { Link, useFetcher, useLocation, useRouteLoaderData } from "react-router";
import { ArrowUpRight, BadgeCheck, Check, Hourglass, ImageUp, Loader2, Lock, LockOpen, RefreshCw, X } from "lucide-react";
import { folderStyle } from "~/lib/accents";
import { cn } from "~/lib/format";
import { prepareImage } from "~/lib/image";
import { site } from "~/lib/site";
import { LogoMark } from "./Logo";
import { Turnstile } from "./Reviews";

/** Where this visitor stands with the subscribe-first entry. Null while the entry is off. */
export type Gate = {
  channel: { url: string; subscribeUrl: string; name: string };
  status: "none" | "pending" | "approved" | "rejected";
  note: string;
  browsing: boolean;
  /** Time of an approval this browser hasn't been told about yet. */
  newApproval: number | null;
  turnstileKey: string | null;
};

export function useGate(): Gate | null {
  return (useRouteLoaderData("routes/site-layout") as { gate: Gate | null } | undefined)?.gate ?? null;
}

/* ───────────── Entry: covers the shop on a first visit ───────────── */

export function EntryGate({ gate, onBrowse }: { gate: Gate; onBrowse: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
    const { overflow } = document.documentElement.style;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = overflow;
    };
  }, []);
  const browse = () => {
    document.cookie = `tk_browse=1; path=/; max-age=${7 * 86_400}; samesite=lax`;
    onBrowse();
  };
  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-labelledby="entry-title"
      tabIndex={-1}
      onKeyDown={(e) => e.key === "Escape" && browse()}
      className="fixed inset-0 z-50 overflow-y-auto overscroll-contain bg-desk outline-none"
    >
      <div className="wrap flex min-h-dvh flex-col">
        <div className="flex min-h-16 items-center justify-between gap-4">
          <span className="flex items-center gap-2.5">
            <LogoMark />
            <span className="font-display text-xl font-bold tracking-[-0.03em]">{site.name}</span>
          </span>
          <button type="button" onClick={browse} className="min-h-11 rounded-md text-[0.95rem] font-medium text-graphite underline-offset-4 hover:text-ink hover:underline">
            Go to the store
          </button>
        </div>
        <div className="grid flex-1 content-center items-center gap-10 pb-14 pt-6 lg:grid-cols-[1fr_1.05fr] lg:gap-16">
          <div>
            <h2 id="entry-title" className="text-[clamp(2.6rem,6vw,5rem)] font-extrabold leading-[0.98] tracking-[-0.035em]">
              Subscribe and the prices drop.
            </h2>
            <AccessPitch gate={gate} />
          </div>
          <AccessFolder gate={gate} />
        </div>
      </div>
    </div>
  );
}

export function AccessPitch({ gate }: { gate: Gate }) {
  return (
    <>
      <p className="mt-6 max-w-[34rem] text-[1.12rem] leading-relaxed text-graphite">
        Subscribers of{" "}
        <a href={gate.channel.url} target="_blank" rel="noopener" className="font-semibold text-ink underline underline-offset-4">{gate.channel.name}</a>{" "}
        on YouTube pay the lower subscriber price and can download the free skills. Send a screenshot once and we'll open it for you.
      </p>
      <p className="mt-4 max-w-[34rem] text-[0.97rem] leading-relaxed text-graphite">
        A person checks every request, so it isn't instant. Don't want to wait? Anyone can buy at the normal price.
      </p>
    </>
  );
}

/* ───────────── The request form, inside a manila folder ───────────── */

type RequestResult = { errors?: Partial<Record<"screenshot" | "channel" | "email" | "form", string>> } | undefined;

export function AccessFolder({ gate }: { gate: Gate }) {
  const fetcher = useFetcher<RequestResult>();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [visited, setVisited] = useState(false);
  const [shot, setShot] = useState<{ name: string; url: string } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const busy = preparing || fetcher.state !== "idle";
  const errors = fetcher.data?.errors ?? {};

  useEffect(() => () => void (shot && URL.revokeObjectURL(shot.url)), [shot]);

  const show = (file: File | undefined) => setShot(file ? { name: file.name || "Screenshot", url: URL.createObjectURL(file) } : null);
  /** Pasted and dropped pictures go through the real file input, so the form works the same way. */
  const take = (files: FileList | undefined) => {
    const file = [...(files ?? [])].find((f) => f.type.startsWith("image/"));
    if (!file || !input.current) return false;
    const dt = new DataTransfer();
    dt.items.add(file);
    input.current.files = dt.files;
    show(file);
    return true;
  };

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const file = data.get("screenshot");
    if (file instanceof File && file.size) {
      setPreparing(true);
      // Phone screenshots can be several MB; shrink them, and send the original if that fails.
      const small = await prepareImage(file, 1600).catch(() => file);
      data.set("screenshot", small, file.name);
      setPreparing(false);
    }
    fetcher.submit(data, { method: "post", action: "/subscribe", encType: "multipart/form-data" });
  };

  return (
    <div className="folder" style={folderStyle("gold")}>
      <div className="folder-tab !h-10 !px-5 !text-base">
        <span>Access request</span>
      </div>
      <div className="folder-face p-3 pt-6 sm:p-5 sm:pt-8">
        <fetcher.Form
          method="post"
          action="/subscribe"
          encType="multipart/form-data"
          noValidate
          onSubmit={submit}
          onPaste={(e) => take(e.clipboardData.files) && e.preventDefault()}
          className="relative rounded-[4px] bg-paper p-5 text-ink sm:p-7"
        >
          <input type="hidden" name="intent" value="request" />
          <ol>
            <Step n={1} title={`Subscribe to ${gate.channel.name}`} done={visited}>
              <a href={gate.channel.subscribeUrl} target="_blank" rel="noopener" onClick={() => setVisited(true)} className="btn btn-ink w-full sm:w-auto">
                Subscribe on YouTube <ArrowUpRight className="size-4" aria-hidden="true" />
              </a>
            </Step>

            <Step n={2} title="Add a screenshot" done={Boolean(shot)}>
              <label
                htmlFor={`${id}-shot`}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  take(e.dataTransfer.files);
                }}
                className={cn(
                  "flex min-h-[5.5rem] cursor-pointer items-center gap-4 rounded-[10px] border border-dashed p-3 pr-4 transition-colors hover:border-ink focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-link",
                  errors.screenshot && !shot ? "border-danger" : "border-rule-strong",
                )}
              >
                {shot ? (
                  <img src={shot.url} alt="Your screenshot" className="h-16 w-16 shrink-0 rounded-md border border-rule object-cover object-top" />
                ) : (
                  <span className="grid size-16 shrink-0 place-items-center rounded-md bg-desk text-graphite"><ImageUp className="size-6" aria-hidden="true" /></span>
                )}
                <span className="min-w-0 text-[0.95rem] leading-snug">
                  <span className="block truncate font-semibold">{shot ? shot.name : "Choose a picture, drop it here or paste it"}</span>
                  <span id={`${id}-shot-hint`} className="mt-0.5 block text-graphite">
                    {shot ? "Choose again to replace it" : "Show the channel page with the Subscribed button and your account picture."}
                  </span>
                </span>
                <input
                  ref={input}
                  id={`${id}-shot`}
                  name="screenshot"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => show(e.target.files?.[0])}
                  aria-invalid={Boolean(errors.screenshot)}
                  aria-describedby={`${id}-shot-hint ${id}-shot-error`}
                  className="sr-only"
                />
              </label>
              <FieldError id={`${id}-shot-error`}>{errors.screenshot}</FieldError>
            </Step>

            <Step n={3} title="Tell us who you are" last>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor={`${id}-channel`} className="field-label">Your YouTube name</label>
                  <input id={`${id}-channel`} name="channel" maxLength={80} autoComplete="off" aria-invalid={Boolean(errors.channel)} aria-describedby={`${id}-channel-error`} className="input" />
                  <FieldError id={`${id}-channel-error`}>{errors.channel}</FieldError>
                </div>
                <div>
                  <label htmlFor={`${id}-email`} className="field-label">Email</label>
                  <input id={`${id}-email`} name="email" type="email" maxLength={200} autoComplete="email" aria-invalid={Boolean(errors.email)} aria-describedby={`${id}-email-error`} className="input" />
                  <FieldError id={`${id}-email-error`}>{errors.email}</FieldError>
                </div>
              </div>
            </Step>
          </ol>

          <div aria-hidden="true" className="absolute -left-[9999px] h-0 overflow-hidden">
            <input name="website" tabIndex={-1} autoComplete="off" />
          </div>
          {gate.turnstileKey && <div className="mt-5"><Turnstile siteKey={gate.turnstileKey} /></div>}
          {errors.form && <p role="alert" className="mt-5 font-medium text-danger">{errors.form}</p>}
          <button className="btn btn-ink btn-lg mt-6 w-full" disabled={busy}>
            {busy && <Loader2 className="size-5 animate-spin" aria-hidden="true" />} Send for approval
          </button>
          <p className="mt-3 text-sm leading-snug text-graphite">
            Used only to check your request. Screenshots are deleted 30 days after we decide.{" "}
            <Link to="/privacy" className="underline underline-offset-2">Privacy policy</Link>
          </p>
        </fetcher.Form>
      </div>
    </div>
  );
}

function Step({ n, title, done, last, children }: { n: number; title: string; done?: boolean; last?: boolean; children: React.ReactNode }) {
  return (
    <li className={cn("grid grid-cols-[2rem_1fr] gap-x-3", !last && "pb-6")}>
      <span
        className={cn(
          "grid size-8 place-items-center rounded-full border-2 font-display text-[0.95rem] font-bold leading-none transition-colors",
          done ? "border-ok bg-ok text-white" : "border-ink",
        )}
      >
        {done ? <Check className="size-4" strokeWidth={3} aria-label={`Step ${n} done`} /> : n}
      </span>
      <div className="min-w-0">
        <h3 className="flex min-h-8 items-center text-lg font-bold">{title}</h3>
        <div className="mt-2.5">{children}</div>
      </div>
    </li>
  );
}

export function FieldError({ id, children }: { id?: string; children?: React.ReactNode }) {
  return (
    <p id={id} aria-live="polite" className={cn("text-[0.92rem] font-medium text-danger", Boolean(children) && "mt-1.5")}>
      {children}
    </p>
  );
}

/* ───────────── Header link & skill page panel ───────────── */

/**
 * Shown once, on the first page an approved person opens. The Get access page says the same
 * thing in full, so there it only counts as seen.
 */
export function ApprovedNotice({ gate }: { gate: Gate }) {
  const { pathname } = useLocation();
  const [closed, setClosed] = useState<number | null>(null);
  const approval = gate.newApproval;
  useEffect(() => {
    if (approval) document.cookie = `tk_welcome=${approval}; path=/; max-age=${400 * 86_400}; samesite=lax`;
  }, [approval]);
  if (!approval || closed === approval || pathname === "/subscribe") return null;
  return (
    <div role="status" className="border-b border-[#b9d9c5] bg-[#e3f1e8]">
      <div className="wrap flex items-center gap-3 py-2">
        <BadgeCheck className="size-5 shrink-0 text-ok" aria-hidden="true" />
        <p className="min-w-0 flex-1 py-1 leading-snug">
          <strong className="font-semibold">You're approved.</strong> Subscriber prices are on, and the free skills are open to download.
        </p>
        <button type="button" onClick={() => setClosed(approval)} aria-label="Close this message" className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-ok/10">
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/** Header: "Get access" until the visitor is approved, then a "Subscriber" label. */
export function AccessLink() {
  const gate = useGate();
  if (!gate) return null;
  if (gate.status === "approved")
    return (
      <Link to="/subscribe" viewTransition className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-[0.95rem] font-semibold text-ok underline-offset-4 hover:underline">
        <BadgeCheck className="size-5" aria-hidden="true" /> Subscriber
      </Link>
    );
  return (
    <Link to="/subscribe" viewTransition className={cn("btn btn-sm", gate.status === "pending" ? "btn-line" : "btn-ink")}>
      {gate.status === "pending" ? <Hourglass className="size-4" aria-hidden="true" /> : <LockOpen className="size-4" aria-hidden="true" />}
      {gate.status === "pending" ? "Being checked" : "Get access"}
    </Link>
  );
}

/** Under the Buy button for everyone who isn't an approved subscriber yet. */
export function SubscriberOffer({ gate, price }: { gate: Gate; price: string }) {
  return (
    <div className="mt-5 border-t border-rule pt-5">
      {gate.status === "pending" ? (
        <p className="flex items-start gap-2 text-[0.95rem] leading-snug">
          <Hourglass className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>We're checking your request. If it's approved you'll pay {price}, so you may want to wait for our email.</span>
        </p>
      ) : (
        <>
          <Link to="/subscribe" viewTransition className="btn btn-line btn-lg w-full">Subscribe and pay {price}</Link>
          <p className="mt-3 text-[0.95rem] leading-snug text-graphite">
            {gate.status === "rejected"
              ? "We couldn't approve your last screenshot. Send a new one to get this price."
              : `For subscribers of ${gate.channel.name} on YouTube, once we've checked a screenshot.`}
          </p>
        </>
      )}
    </div>
  );
}

/** Replaces the download button of a free skill until the visitor is approved. */
export function LockedPanel({ gate }: { gate: Gate }) {
  if (gate.status === "pending")
    return (
      <div className="mt-6 rounded-lg bg-desk p-4">
        <p className="flex items-center gap-2 font-semibold"><Hourglass className="size-4" aria-hidden="true" /> Your request is being checked</p>
        <p className="mt-1 text-[0.95rem] leading-snug text-graphite">This download opens as soon as you're approved. We'll email you.</p>
      </div>
    );
  return (
    <div className="mt-6">
      <Link to="/subscribe" viewTransition className="btn btn-ink btn-lg w-full">
        {gate.status === "rejected" ? <RefreshCw className="size-5" aria-hidden="true" /> : <Lock className="size-5" aria-hidden="true" />}
        {gate.status === "rejected" ? "Send a new screenshot" : "Subscribe to download"}
      </Link>
      <p className="mt-3 text-[0.95rem] leading-snug text-graphite">
        {gate.status === "rejected"
          ? "We couldn't approve your last request."
          : `Free skills are for approved subscribers of ${gate.channel.name} on YouTube.`}
      </p>
    </div>
  );
}
