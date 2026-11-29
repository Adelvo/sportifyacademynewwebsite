"use client";

import { usePathname } from "next/navigation";
import { useReportWebVitals } from "next/web-vitals";
import { useEffect } from "react";
import { CONSENT_EVENT, type ConsentState } from "@/lib/analytics/client/consent";
import { getController } from "@/lib/analytics/client/tracker";
import { ConsentBanner } from "./ConsentBanner";

/** Stable reference, so Next.js registers the Web Vitals listeners only once. */
const reportVital: Parameters<typeof useReportWebVitals>[0] = (metric) => getController().vital(metric.name, metric.value);

/** Mounted once in the public site layout. Does nothing until the visitor consents. */
export function AnalyticsProvider() {
  const pathname = usePathname();

  useReportWebVitals(reportVital);

  useEffect(() => {
    const controller = getController();
    void controller.start();
    const onConsent = (event: Event) => {
      const state = (event as CustomEvent<ConsentState>).detail;
      if (state.analytics) void controller.start(state).then(() => controller.setReplay(state.replay));
      else controller.stop();
    };
    window.addEventListener(CONSENT_EVENT, onConsent);
    return () => window.removeEventListener(CONSENT_EVENT, onConsent);
  }, []);

  useEffect(() => {
    getController().routeChanged(pathname);
  }, [pathname]);

  return <ConsentBanner />;
}
