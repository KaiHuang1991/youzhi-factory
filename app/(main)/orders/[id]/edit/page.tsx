"use client";

import { useParams } from "next/navigation";
import { OrderForm } from "@/components/order-form";

export default function Page() {
  const params = useParams<{ id: string }>();
  return <OrderForm id={params.id} />;
}
