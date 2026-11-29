import type { Metadata } from "next";
import { Suspense } from "react";
import { InsightsView } from "@/components/admin/views/InsightsView";

export const metadata: Metadata = { title: "Behavior Insights" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <InsightsView />
    </Suspense>
  );
}
