import type { Part, Variant } from "./types";

/** 开单混装组成色常用选项（不依赖产品档案是否已建单色规格） */
export const MIX_COLOR_PRESETS = ["粉色", "紫色", "蓝色", "白色", "绿色", "透明", "黄色", "米色", "红色"];

/** 成品颜色是否为混色/混装（需勾选组成单色） */
export function isMixColor(color: string) {
  const c = (color || "").trim();
  if (!c) return false;
  return (
    c === "混色" ||
    c === "混装" ||
    c.startsWith("混色") ||
    c.startsWith("混装") ||
    c.includes("混色") ||
    c.includes("混装")
  );
}

type ProductLike = { variants?: Variant[] };

/** 同款单色规格（排除混装/混色） */
export function solidVariants(product: ProductLike | undefined | null): Variant[] {
  if (!product?.variants?.length) return [];
  return product.variants.filter((item) => !isMixColor(item.color));
}

/** 同款混装/混色规格（取第一个） */
export function mixVariantOf(product: ProductLike | undefined | null): Variant | undefined {
  return product?.variants?.find((item) => isMixColor(item.color));
}

/** 规范化组成色：去空、去重、排除混色/混装本身 */
export function normalizeMixColors(colors: unknown): string[] {
  const list = Array.isArray(colors) ? colors : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const color = String(raw || "").trim();
    if (!color || isMixColor(color)) continue;
    if (seen.has(color)) continue;
    seen.add(color);
    out.push(color);
  }
  return out;
}

/** 读取行上的组成色；兼容旧字段 mixVariantIds */
export function lineMixColors(
  line: { mixColors?: string[]; mixVariantIds?: string[]; color?: string },
  product?: { variants?: { id: string; color: string }[] } | null,
): string[] {
  const direct = normalizeMixColors(line.mixColors);
  if (direct.length) return direct;
  if (!line.mixVariantIds?.length || !product?.variants?.length) return [];
  return normalizeMixColors(
    line.mixVariantIds.map((id) => product.variants!.find((item) => item.id === id)?.color || ""),
  );
}

/** 把整数总量尽量均分到 n 份，余数给前几份 */
export function splitInt(total: number, n: number): number[] {
  if (n <= 0) return [];
  const safe = Math.max(0, Math.floor(total));
  const base = Math.floor(safe / n);
  const rem = safe % n;
  return Array.from({ length: n }, (_, index) => base + (index < rem ? 1 : 0));
}

/** BOM 模板配件 + 成品颜色 → 优先同名同色配件，其次混装，否则回退模板 */
export function resolvePartForColor<T extends Pick<Part, "id" | "name" | "sku" | "spec" | "unit">>(
  template: T,
  color: string,
  parts: T[],
): T {
  const c = (color || "").trim();
  if (!c) return template;
  const sameName = parts.filter((item) => item.name === template.name);
  if (!sameName.length) return template;
  const exact = sameName.find((item) => item.spec === c);
  if (exact) return exact;
  const fuzzy = sameName.find((item) => item.spec.includes(c) || c.includes(item.spec));
  if (fuzzy) return fuzzy;
  const mixed = sameName.find((item) => item.spec === "混装" || item.spec.includes("混"));
  if (mixed) return mixed;
  return template;
}

export function mixColorLabel(
  mixColors: string[] | undefined,
  baseColor = "混装",
  product?: { variants?: { id: string; color: string }[] },
  mixVariantIds?: string[],
) {
  const base = (baseColor || "").trim() || "混装";
  const colors = lineMixColors({ mixColors, mixVariantIds, color: base }, product);
  if (!colors.length) return base;
  return `${base}(${colors.join("、")})`;
}

type BomLink = { partId: string; qty: number };
type BomPart = Pick<Part, "id" | "name" | "sku" | "spec" | "unit">;
type BomProduct = {
  bom?: BomLink[];
  variants?: { id: string; color: string }[];
};
type MixLine = { color?: string; mixColors?: string[]; mixVariantIds?: string[] };

/** 一行成品件数 → 配件件数（混装按组成色均分并匹配同色配件） */
export function expandLineBomNeeds(
  line: MixLine,
  product: BomProduct | undefined,
  parts: BomPart[],
  pieces: number,
): Map<string, number> {
  const needs = new Map<string, number>();
  if (pieces <= 0 || !product?.bom?.length) return needs;

  const addForColor = (count: number, color: string) => {
    if (count <= 0) return;
    for (const link of product.bom || []) {
      const template = parts.find((item) => item.id === link.partId);
      if (!template) continue;
      const part = resolvePartForColor(template, color, parts);
      const qty = count * Math.max(0, link.qty);
      if (qty <= 0) continue;
      needs.set(part.id, (needs.get(part.id) || 0) + qty);
    }
  };

  const colors = lineMixColors(line, product);
  if (isMixColor(line.color || "") && colors.length >= 2) {
    const shares = splitInt(pieces, colors.length);
    colors.forEach((color, index) => addForColor(shares[index], color));
    return needs;
  }
  addForColor(pieces, line.color || "");
  return needs;
}
