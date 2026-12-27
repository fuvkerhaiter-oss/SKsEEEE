import { cn, formatPrice } from "~/lib/format";

/** `subscriber_price_cents` is set only when approved subscribers pay less than `price_cents`. */
export type Priced = { price_cents: number; subscriber_price_cents?: number | null };

/** One sentence for screen readers and link labels. */
export const priceText = (s: Priced) =>
  s.subscriber_price_cents == null
    ? formatPrice(s.price_cents)
    : `normal price ${formatPrice(s.price_cents)}, ${formatPrice(s.subscriber_price_cents)} for subscribers only`;

/**
 * The price on a folder: one amount, or the normal price above the subscriber price.
 * The normal price isn't struck through: everyone else really pays it.
 */
export function FolderPrice({ skill, className }: { skill: Priced; className?: string }) {
  if (skill.subscriber_price_cents == null)
    return <span className={cn("block font-display text-2xl font-bold", className)}>{formatPrice(skill.price_cents)}</span>;
  return (
    <span className="block leading-tight">
      <span className="block text-[0.95rem] font-medium">Normal price {formatPrice(skill.price_cents)}</span>
      <span className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <span className={cn("font-display text-2xl font-bold", className)}>{formatPrice(skill.subscriber_price_cents)}</span>
        <span className="text-[0.95rem] font-semibold">for subscribers only</span>
      </span>
    </span>
  );
}

/** Both prices as two rows, for the panel on a skill's own page. */
export function PanelPrice({ skill }: { skill: Priced }) {
  if (skill.subscriber_price_cents == null)
    return <p className="font-display text-5xl font-extrabold tracking-[-0.03em]">{formatPrice(skill.price_cents)}</p>;
  return (
    <dl>
      <div className="flex items-baseline justify-between gap-3 border-b border-rule pb-3">
        <dt className="text-graphite">Normal price</dt>
        <dd className="font-display text-2xl font-bold">{formatPrice(skill.price_cents)}</dd>
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 pt-3">
        <dt className="font-semibold">For subscribers only</dt>
        <dd className="font-display text-5xl font-extrabold tracking-[-0.03em]">{formatPrice(skill.subscriber_price_cents)}</dd>
      </div>
    </dl>
  );
}
