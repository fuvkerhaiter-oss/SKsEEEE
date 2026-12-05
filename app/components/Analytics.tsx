import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

/**
 * Reports page views and how long each page stays visible. Cookieless: nothing
 * is stored in the browser. Honours Global Privacy Control and Do Not Track.
 */
export function Analytics() {
  const location = useLocation();
  const state = useRef<{ pv: string | null; acc: number; visibleSince: number | null }>({ pv: null, acc: 0, visibleSince: null });
  const firstView = useRef(true);

  const optedOut = () => {
    const n = navigator as Navigator & { globalPrivacyControl?: boolean };
    return n.globalPrivacyControl === true || n.doNotTrack === "1";
  };

  const visibleMs = () => {
    const s = state.current;
    return Math.round(s.acc + (s.visibleSince !== null ? performance.now() - s.visibleSince : 0));
  };

  const sendEngagement = () => {
    const s = state.current;
    if (!s.pv) return;
    const body = JSON.stringify({ pv: s.pv, ms: visibleMs() });
    if (!navigator.sendBeacon?.("/api/t/eng", body)) {
      fetch("/api/t/eng", { method: "POST", body, keepalive: true }).catch(() => {});
    }
  };

  // A new page view on every path change (filters and search on the same page don't count).
  useEffect(() => {
    if (optedOut()) return;
    sendEngagement(); // close out the previous page
    const s = state.current;
    s.pv = null;
    s.acc = 0;
    s.visibleSince = document.visibilityState === "visible" ? performance.now() : null;

    const params = new URLSearchParams(location.search);
    const payload = {
      path: location.pathname,
      title: document.title,
      referrer: firstView.current ? document.referrer : "",
      utm_source: params.get("utm_source") ?? "",
      utm_medium: params.get("utm_medium") ?? "",
      utm_campaign: params.get("utm_campaign") ?? "",
      screen: `${window.screen.width}x${window.screen.height}`,
      language: navigator.language,
    };
    firstView.current = false;
    let current = true;
    fetch("/api/t/pv", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), keepalive: true })
      .then((r) => (r.status === 200 ? (r.json() as Promise<{ pv?: string }>) : null))
      .then((d: { pv?: string } | null) => {
        if (current && d?.pv) state.current.pv = d.pv;
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  // Count only the time the tab is actually visible; report when it's hidden or closed.
  useEffect(() => {
    if (optedOut()) return;
    const s = state.current;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        if (s.visibleSince !== null) {
          s.acc += performance.now() - s.visibleSince;
          s.visibleSince = null;
        }
        sendEngagement();
      } else {
        s.visibleSince = performance.now();
      }
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") sendEngagement();
    }, 30_000);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", sendEngagement);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", sendEngagement);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
