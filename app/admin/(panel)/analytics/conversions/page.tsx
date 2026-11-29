import type { Metadata } from "next";
import { Suspense } from "react";
import { ConversionsView } from "@/components/admin/views/ConversionsView";

export const metadata: Metadata = { title: "Conversions" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <ConversionsView />
    </Suspense>
  );
}
