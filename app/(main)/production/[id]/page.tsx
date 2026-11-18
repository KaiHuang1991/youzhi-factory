"use client";

import { useParams } from "next/navigation";
import { ProductionDetail } from "@/components/production-page";

export default function Page() {
  const params = useParams<{ id: string }>();
  return <ProductionDetail id={params.id} />;
}
