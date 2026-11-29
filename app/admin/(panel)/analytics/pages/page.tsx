import type { Metadata } from "next";
import { Suspense } from "react";
import { PagesView } from "@/components/admin/views/PagesView";

export const metadata: Metadata = { title: "Pages" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <PagesView />
    </Suspense>
  );
}
