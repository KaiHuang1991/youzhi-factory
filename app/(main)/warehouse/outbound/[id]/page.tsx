"use client";

import { useParams } from "next/navigation";
import { OutboundDetail } from "@/components/warehouse-pages";

export default function Page() {
  const params = useParams<{ id: string }>();
  return <OutboundDetail id={params.id} />;
}
