import type { Metadata } from "next";
import { Suspense } from "react";
import { RealtimeView } from "@/components/admin/views/RealtimeView";

export const metadata: Metadata = { title: "Real-Time" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RealtimeView />
    </Suspense>
  );
}
