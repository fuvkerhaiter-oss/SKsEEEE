import { useEffect, useState } from "react";
import { useNavigation } from "react-router";

/**
 * Thin bar across the top while a page loads. Waits 150 ms before showing,
 * so instant navigations don't flicker.
 */
export function NavProgress() {
  const busy = useNavigation().state !== "idle";
  const [phase, setPhase] = useState<"idle" | "loading" | "done">("idle");

  useEffect(() => {
    if (busy) {
      const t = setTimeout(() => setPhase("loading"), 150);
      return () => clearTimeout(t);
    }
    setPhase((p) => (p === "loading" ? "done" : "idle"));
  }, [busy]);

  useEffect(() => {
    if (phase !== "done") return;
    const t = setTimeout(() => setPhase("idle"), 450);
    return () => clearTimeout(t);
  }, [phase]);

  const style: React.CSSProperties =
    phase === "loading"
      ? { transform: "scaleX(0.85)", opacity: 1, transition: "transform 2.4s cubic-bezier(0.1, 0.7, 0.2, 1), opacity 150ms" }
      : phase === "done"
        ? { transform: "scaleX(1)", opacity: 0, transition: "transform 200ms ease-out, opacity 250ms ease 180ms" }
        : { transform: "scaleX(0)", opacity: 0, transition: "none" };

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-[3px] origin-left bg-ink"
      style={style}
    />
  );
}
