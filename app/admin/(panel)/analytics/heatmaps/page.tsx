import type { Metadata } from "next";
import { Suspense } from "react";
import { HeatmapsView } from "@/components/admin/views/HeatmapsView";

export const metadata: Metadata = { title: "Heatmaps" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <HeatmapsView />
    </Suspense>
  );
}
