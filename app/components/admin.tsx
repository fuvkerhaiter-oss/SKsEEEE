import { cn } from "~/lib/format";

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: React.ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-4xl font-bold">{title}</h1>
        {subtitle && <p className="mt-1.5 text-graphite">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

const statusStyles: Record<string, string> = {
  published: "bg-[#e3f1e8] text-ok",
  draft: "bg-[#e6e8ed] text-graphite",
  coming_soon: "bg-[#e1e9f6] text-link",
  pending: "bg-[#f6ead2] text-warn",
  approved: "bg-[#e3f1e8] text-ok",
  rejected: "bg-[#f8e6e2] text-danger",
  archived: "bg-[#f6ead2] text-warn",
  uploading: "bg-[#e1e9f6] text-link",
  ready: "bg-[#e3f1e8] text-ok",
};
const statusLabels: Record<string, string> = {
  published: "Published",
  draft: "Draft",
  coming_soon: "Coming soon",
  pending: "Waiting",
  approved: "Approved",
  rejected: "Declined",
  archived: "Archived",
  uploading: "Uploading",
  ready: "Ready",
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-[0.8rem] font-semibold", statusStyles[status] ?? statusStyles.draft)}>
      {statusLabels[status] ?? status}
    </span>
  );
}

/** Bar chart of the last 30 days. Each bar has a <title> so values are readable on hover. */
export function DayBars({ values, format, label }: { values: number[]; format: (n: number) => string; label: string }) {
  const max = Math.max(1, ...values);
  const today = new Date();
  return (
    <svg viewBox="0 0 300 64" preserveAspectRatio="none" className="mt-4 h-16 w-full" role="img" aria-label={label}>
      {values.map((v, i) => {
        const h = v ? Math.max(3, (v / max) * 60) : 1.5;
        const d = new Date(today.getTime() - (29 - i) * 86_400_000);
        return (
          <rect key={i} x={i * 10 + 1} y={64 - h} width={8} height={h} rx={1.5} fill={v ? "#1b1f3b" : "#c9cdd6"}>
            <title>{`${d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}: ${format(v)}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}
