import type { Metadata } from "next";
import { Suspense } from "react";
import { PerformanceView } from "@/components/admin/views/PerformanceView";

export const metadata: Metadata = { title: "Performance" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <PerformanceView />
    </Suspense>
  );
}
