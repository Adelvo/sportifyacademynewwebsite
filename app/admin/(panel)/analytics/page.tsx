import type { Metadata } from "next";
import { Suspense } from "react";
import { OverviewView } from "@/components/admin/views/OverviewView";

export const metadata: Metadata = { title: "Overview" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <OverviewView />
    </Suspense>
  );
}
