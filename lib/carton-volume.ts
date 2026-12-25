/** 外箱尺寸换算体积。未写单位时按厘米；三边都不超过 3 时按米。 */

const DIM =
  /(\d+(?:\.\d+)?)\s*[x×X*＊]\s*(\d+(?:\.\d+)?)\s*[x×X*＊]\s*(\d+(?:\.\d+)?)\s*(mm|毫米|cm|厘米|m|米|inch|in|英寸)?/i;

const VOLUME = /^(\d+(?:\.\d+)?)\s*(m³|m3|立方米|立方|方)$/i;

function toMeters(value: number, unit: string) {
  if (unit === "mm" || unit === "毫米") return value / 1000;
  if (unit === "m" || unit === "米") return value;
  if (unit === "inch" || unit === "in" || unit === "英寸") return value * 0.0254;
  return value / 100;
}

/** 单箱体积，立方米。认不出尺寸时返回 null。 */
export function cartonVolumeM3(outerSize: string): number | null {
  const text = String(outerSize || "").trim();
  if (!text) return null;
  const direct = text.match(VOLUME);
  if (direct) {
    const volume = Number(direct[1]);
    return volume > 0 ? volume : null;
  }
  const hit = text.match(DIM);
  if (!hit) return null;
  const sides = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  if (sides.some((side) => !Number.isFinite(side) || side <= 0)) return null;
  const unit = (hit[4] || "").toLowerCase();
  const meters =
    unit === ""
      ? Math.max(...sides) <= 3
        ? sides
        : sides.map((side) => side / 100)
      : sides.map((side) => toMeters(side, unit));
  const volume = meters[0] * meters[1] * meters[2];
  return volume > 0 ? volume : null;
}

/** 本行体积 = 单箱体积 × 箱数。 */
export function lineVolumeM3(outerSize: string, boxCount: number): number | null {
  const each = cartonVolumeM3(outerSize);
  const boxes = Number(boxCount) || 0;
  if (each == null || boxes <= 0) return null;
  return each * boxes;
}

export function formatVolumeM3(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  const text = value.toFixed(4).replace(/\.?0+$/, "");
  return `${text}m³`;
}

export function orderVolumeM3(lines: { outerSize: string; boxCount: number }[]) {
  let total = 0;
  let counted = 0;
  for (const line of lines) {
    const volume = lineVolumeM3(line.outerSize, line.boxCount);
    if (volume == null) continue;
    total += volume;
    counted += 1;
  }
  return counted ? total : null;
}
