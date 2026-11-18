"use client";

import { useParams } from "next/navigation";
import { ScheduleDetail } from "@/components/schedule-page";

export default function Page() {
  const params = useParams<{ id: string }>();
  return <ScheduleDetail id={params.id} />;
}
