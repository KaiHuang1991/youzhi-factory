"use client";

import { Suspense } from "react";
import { PartsInboundPage } from "@/components/parts-floor";

export default function Page() {
  return (
    <Suspense fallback={null}>
      <PartsInboundPage />
    </Suspense>
  );
}
