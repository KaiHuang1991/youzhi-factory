import type { ListStamp } from "@/lib/order-list-stamp";
import type { PackOrderStamp } from "@/lib/pack-board";

export function OrderStamp({
  stamp,
  title,
}: {
  stamp: ListStamp | PackOrderStamp;
  title?: string;
}) {
  return (
    <span className={`order-stamp order-stamp-${stamp.key}`} title={title || stamp.label}>
      {stamp.label}
    </span>
  );
}
