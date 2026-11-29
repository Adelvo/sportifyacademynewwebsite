import type { Metadata } from "next";
import { Suspense } from "react";
import { RecordingsView } from "@/components/admin/views/RecordingsView";

export const metadata: Metadata = { title: "Session Recordings" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RecordingsView />
    </Suspense>
  );
}
