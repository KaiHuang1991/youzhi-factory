"use client";

import { useParams } from "next/navigation";
import { InboundDetail } from "@/components/warehouse-pages";

export default function Page() {
  const params = useParams<{ id: string }>();
  return <InboundDetail id={params.id} />;
}
