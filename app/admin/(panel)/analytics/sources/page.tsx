import type { Metadata } from "next";
import { Suspense } from "react";
import { SourcesView } from "@/components/admin/views/SourcesView";

export const metadata: Metadata = { title: "Traffic Sources" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <SourcesView />
    </Suspense>
  );
}
