import type { PackOrderStamp } from "@/lib/pack-board";

export function OrderStamp({ stamp, title }: { stamp: PackOrderStamp; title?: string }) {
  return (
    <span className={`order-stamp order-stamp-${stamp.key}`} title={title || stamp.label}>
      {stamp.label}
    </span>
  );
}
