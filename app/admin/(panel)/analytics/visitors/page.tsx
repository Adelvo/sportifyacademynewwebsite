import type { Metadata } from "next";
import { Suspense } from "react";
import { VisitorsView } from "@/components/admin/views/VisitorsView";

export const metadata: Metadata = { title: "Visitors" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <VisitorsView />
    </Suspense>
  );
}
