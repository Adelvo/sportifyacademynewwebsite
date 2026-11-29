import type { Metadata } from "next";
import { Suspense } from "react";
import { JourneysView } from "@/components/admin/views/JourneysView";

export const metadata: Metadata = { title: "Visitor Journeys" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <JourneysView />
    </Suspense>
  );
}
