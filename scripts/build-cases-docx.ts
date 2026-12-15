/**
 * 根据 docs/cases/scenario-cases.json 生成《业务场景案例文档.docx》
 * 流程以流程图展示（非表格）；不修改用户手册。
 */
import fs from "fs";
import path from "path";
import { Resvg } from "@resvg/resvg-js";
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  PageNumber,
  Paragraph,
  TextRun,
  Header,
  Footer,
  PageBreak,
  Table,
  TableRow,
  TableCell,
  WidthType,
  ShadingType,
} from "docx";

const root = path.resolve(__dirname, "..");
const jsonPath = path.join(root, "docs", "cases", "scenario-cases.json");
const shotDir = path.join(root, "docs", "manual-screenshots");
const flowDir = path.join(root, "docs", "cases", "flows");
const outPath = path.join(root, "docs", "业务场景案例文档.docx");
const outPathSafe = path.join(root, "docs", `业务场景案例文档-${Date.now()}.docx`);

type Step = {
  no: number;
  actor: string;
  role: string;
  action: string;
  detail: string;
  result: string;
  ok: boolean;
};

type CaseDoc = {
  id: string;
  title: string;
  goal: string;
  precondition: string;
  steps: Step[];
  conclusion: string;
  orderNo?: string;
  finalStatus?: string;
  shipProgress?: string;
  passed: boolean;
};

const CASE_SHOTS: Record<string, { file: string; caption: string }[]> = {
  A: [
    { file: "04-sales-new-order.png", caption: "界面参考：业务新建销售单" },
    { file: "14-wh-outbound.png", caption: "界面参考：仓库出库送货" },
  ],
  B: [
    { file: "07-pack-schedule.png", caption: "界面参考：包装排单" },
    { file: "13-wh-inbound.png", caption: "界面参考：仓库包装入库" },
  ],
  C: [
    { file: "10-machine-queue.png", caption: "界面参考：一楼待生产" },
    { file: "12-machine-parts-inbound.png", caption: "界面参考：配件入库" },
  ],
  D: [
    { file: "05-sales-order-detail.png", caption: "界面参考：订单详情与发货进度" },
    { file: "16-wh-reservations.png", caption: "界面参考：占用 / 本单池" },
  ],
  E: [{ file: "02-sales-home.png", caption: "界面参考：业务工作台待办与消息" }],
  F: [{ file: "03-sales-orders.png", caption: "界面参考：销售单列表" }],
  G: [{ file: "05-sales-order-detail.png", caption: "界面参考：申请发货（系统会拦截超发）" }],
  H: [{ file: "02-sales-home.png", caption: "界面参考：业务侧收款与关单入口" }],
  I: [{ file: "08-pack-bom.png", caption: "界面参考：外购可无物料关联；自制需在产品物料管理关联" }],
  J: [{ file: "14-wh-outbound.png", caption: "界面参考：出库申请在确认前可撤回" }],
  K: [{ file: "01-login.png", caption: "界面参考：各部门账号登录后权限不同" }],
  L: [
    { file: "15-wh-stock.png", caption: "界面参考：仓库库存（退货回仓）" },
    { file: "16-wh-reservations.png", caption: "界面参考：占用中（hold 退货）" },
  ],
  M: [
    { file: "04-sales-new-order.png", caption: "界面参考：业务编辑可添加产品行" },
    { file: "05-sales-order-detail.png", caption: "界面参考：加行后继续安排" },
  ],
  N: [
    { file: "05-sales-order-detail.png", caption: "界面参考：业务改小箱数" },
    { file: "14-wh-outbound.png", caption: "界面参考：仓库按申请数量出库" },
  ],
};

const ROLE_COLOR: Record<string, string> = {
  业务: "#1F6FEB",
  包装: "#0E8A5F",
  生产部: "#B45309",
  仓库: "#7C3AED",
  管理员: "#334155",
  "—": "#64748B",
  系统: "#64748B",
};

function xmlEsc(text: string) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function wrapText(text: string, maxChars: number) {
  const raw = String(text || "").replace(/\s+/g, " ").trim();
  if (!raw) return [] as string[];
  const lines: string[] = [];
  let cur = "";
  for (const ch of raw) {
    cur += ch;
    if (cur.length >= maxChars) {
      lines.push(cur);
      cur = "";
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

function stepFill(step: Step) {
  if (!step.ok) return { fill: "#FEE2E2", stroke: "#DC2626" };
  if (step.actor === "系统" || step.role === "—") return { fill: "#F1F5F9", stroke: "#64748B" };
  const map: Record<string, { fill: string; stroke: string }> = {
    业务: { fill: "#DBEAFE", stroke: "#1D4ED8" },
    包装: { fill: "#D1FAE5", stroke: "#047857" },
    生产部: { fill: "#FFEDD5", stroke: "#C2410C" },
    仓库: { fill: "#EDE9FE", stroke: "#6D28D9" },
    管理员: { fill: "#E2E8F0", stroke: "#334155" },
  };
  return map[step.role] || { fill: "#ECFDF5", stroke: "#059669" };
}

/** 本地生成清晰宽幅流程图 PNG，避免 mermaid.ink 过窄/JPEG 变形 */
function renderFlowPng(c: CaseDoc, outFile: string) {
  const width = 720;
  const boxW = 560;
  const boxX = (width - boxW) / 2;
  const lineH = 18;
  const padY = 12;
  const gap = 28;
  const arrowH = 22;
  let y = 36;
  const parts: string[] = [];

  parts.push(
    `<text x="${width / 2}" y="24" text-anchor="middle" font-family="Microsoft YaHei, sans-serif" font-size="16" font-weight="700" fill="#1F4E79">场景 ${xmlEsc(c.id)}：${xmlEsc(c.title)}</text>`,
  );

  for (let i = 0; i < c.steps.length; i++) {
    const s = c.steps[i];
    const who = s.role && s.role !== "—" ? `${s.actor}（${s.role}）` : s.actor;
    const lines = [
      `${s.no}. ${who}`,
      ...wrapText(s.action, 28),
      ...wrapText(s.detail ? `内容：${s.detail}` : "", 30),
      ...wrapText(`${s.ok ? "✓" : "✗"} ${s.result}`, 30),
    ].filter(Boolean);
    const boxH = padY * 2 + lines.length * lineH + 4;
    const color = stepFill(s);
    parts.push(
      `<rect x="${boxX}" y="${y}" width="${boxW}" height="${boxH}" rx="10" ry="10" fill="${color.fill}" stroke="${color.stroke}" stroke-width="2"/>`,
    );
    lines.forEach((line, idx) => {
      const ty = y + padY + (idx + 1) * lineH - 4;
      const weight = idx === 0 ? "700" : "400";
      const fill = idx === 0 ? "#0F172A" : idx === lines.length - 1 ? (s.ok ? "#166534" : "#B91C1C") : "#334155";
      parts.push(
        `<text x="${width / 2}" y="${ty}" text-anchor="middle" font-family="Microsoft YaHei, sans-serif" font-size="${idx === 0 ? 14 : 13}" font-weight="${weight}" fill="${fill}">${xmlEsc(line)}</text>`,
      );
    });
    y += boxH;
    if (i < c.steps.length - 1) {
      const ax = width / 2;
      parts.push(`<line x1="${ax}" y1="${y + 2}" x2="${ax}" y2="${y + arrowH - 2}" stroke="#2563EB" stroke-width="2"/>`);
      parts.push(
        `<polygon points="${ax},${y + arrowH + 4} ${ax - 6},${y + arrowH - 6} ${ax + 6},${y + arrowH - 6}" fill="#2563EB"/>`,
      );
      y += gap;
    }
  }

  const height = y + 36;
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#FFFFFF"/>
  ${parts.join("\n  ")}
</svg>`;
  fs.writeFileSync(outFile.replace(/\.png$/i, ".svg"), svg, "utf8");
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: width },
    font: { loadSystemFonts: true },
    background: "white",
  });
  const rendered = resvg.render();
  fs.writeFileSync(outFile, rendered.asPng());
  return { width: rendered.width, height: rendered.height };
}

function jpegSize(data: Buffer): { width: number; height: number } | null {
  let i = 2;
  while (i < data.length - 8) {
    if (data[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = data[i + 1];
    if (marker === 0xd9 || marker === 0xda) break;
    const len = data.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { height: data.readUInt16BE(i + 5), width: data.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  return null;
}

function pngSize(data: Buffer): { width: number; height: number } | null {
  if (data.length < 24 || data[0] !== 0x89 || data[1] !== 0x50) return null;
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

function imageMeta(data: Buffer): { type: "jpg" | "png"; width: number; height: number } | null {
  if (data[0] === 0xff && data[1] === 0xd8) {
    const size = jpegSize(data);
    if (!size || size.width < 1 || size.height < 1) return null;
    return { type: "jpg", ...size };
  }
  const size = pngSize(data);
  if (!size || size.width < 1 || size.height < 1) return null;
  return { type: "png", ...size };
}

function fitBox(width: number, height: number, maxW: number, maxH: number) {
  const scale = Math.min(maxW / width, maxH / height, 1);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function img(name: string, dir = shotDir) {
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) return null;
  return fs.readFileSync(file);
}

/** 按真实宽高比嵌入，避免流程图被纵向拉扁/拉高 */
function shotFit(dir: string, name: string, maxW: number, maxH: number) {
  const data = img(name, dir);
  if (!data) return null;
  const meta = imageMeta(data);
  if (!meta) return null;
  const box = fitBox(meta.width, meta.height, maxW, maxH);
  return new ImageRun({
    type: meta.type,
    data,
    transformation: { width: box.width, height: box.height },
    altText: { title: name, description: `${meta.width}x${meta.height}`, name },
  });
}

function h1(text: string) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_1,
    spacing: { before: 360, after: 160 },
    children: [new TextRun({ text, bold: true, font: "微软雅黑", size: 32, color: "1F4E79" })],
  });
}

function h2(text: string) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2,
    spacing: { before: 260, after: 120 },
    children: [new TextRun({ text, bold: true, font: "微软雅黑", size: 26, color: "2E75B6" })],
  });
}

function p(text: string, opts?: { bold?: boolean; color?: string }) {
  return new Paragraph({
    spacing: { after: 100, line: 340 },
    children: [new TextRun({ text, font: "微软雅黑", size: 21, bold: opts?.bold, color: opts?.color })],
  });
}

function caption(text: string) {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 60, after: 160 },
    children: [new TextRun({ text, font: "微软雅黑", size: 17, italics: true, color: "666666" })],
  });
}

/** Word 内嵌垂直流程图（无表格） */
function flowParagraphs(steps: Step[]) {
  const nodes: Paragraph[] = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const color = (ROLE_COLOR[s.role] || ROLE_COLOR["—"]).replace("#", "");
    const who = s.role && s.role !== "—" ? `${s.actor}（${s.role}）` : s.actor;
    const line1 = `${s.no}. ${who} · ${s.action}`;
    const line2 = s.detail ? `内容：${s.detail}` : "";
    const line3 = `结果：${s.result}`;
    nodes.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        border: {
          top: { style: BorderStyle.SINGLE, size: 16, color, space: 10 },
          bottom: { style: BorderStyle.SINGLE, size: 16, color, space: 10 },
          left: { style: BorderStyle.SINGLE, size: 16, color, space: 12 },
          right: { style: BorderStyle.SINGLE, size: 16, color, space: 12 },
        },
        spacing: { before: 60, after: 40 },
        shading: {
          type: ShadingType.CLEAR,
          fill: s.ok ? (s.actor === "系统" ? "F8FAFC" : "F0FDF4") : "FEF2F2",
        },
        children: [new TextRun({ text: line1, font: "微软雅黑", size: 20, bold: true })],
      }),
    );
    if (line2) {
      nodes.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 20 },
          children: [new TextRun({ text: line2, font: "微软雅黑", size: 18, color: "444444" })],
        }),
      );
    }
    nodes.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 40 },
        children: [
          new TextRun({
            text: line3,
            font: "微软雅黑",
            size: 18,
            color: s.ok ? "2E7D32" : "C62828",
            bold: true,
          }),
        ],
      }),
    );
    if (i < steps.length - 1) {
      nodes.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 20, after: 20 },
          children: [new TextRun({ text: "↓", font: "微软雅黑", size: 36, color: "2E75B6", bold: true })],
        }),
      );
    }
  }
  return nodes;
}

function cell(text: string, width: number, opts?: { header?: boolean; ok?: boolean }) {
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    shading: opts?.header
      ? { type: ShadingType.CLEAR, fill: "D6E3F0" }
      : opts?.ok === false
        ? { type: ShadingType.CLEAR, fill: "FCE4E4" }
        : undefined,
    children: [
      new Paragraph({
        spacing: { after: 40 },
        children: [new TextRun({ text, font: "微软雅黑", size: opts?.header ? 18 : 17, bold: !!opts?.header })],
      }),
    ],
  });
}

async function main() {
  if (!fs.existsSync(jsonPath)) {
    throw new Error(`缺少 ${jsonPath}，请先运行 npx tsx scripts/simulate-cases.ts`);
  }
  const payload = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as {
    generatedAt: string;
    note: string;
    summary: { total: number; passed: number; failed: number };
    cases: CaseDoc[];
  };

  fs.mkdirSync(flowDir, { recursive: true });
  console.log("生成本地流程图 PNG…");
  for (const c of payload.cases) {
    const pngPath = path.join(flowDir, `case-${c.id}.png`);
    try {
      const size = renderFlowPng(c, pngPath);
      console.log(`  场景 ${c.id}: ${size.width}x${size.height}`);
    } catch (error) {
      console.warn(`  场景 ${c.id}: 生成失败`, error instanceof Error ? error.message : error);
    }
    fs.rmSync(path.join(flowDir, `case-${c.id}.jpg`), { force: true });
    fs.rmSync(path.join(flowDir, `case-${c.id}.mmd`), { force: true });
  }

  const children: (Paragraph | Table)[] = [];

  children.push(
    new Paragraph({ spacing: { before: 1000 }, children: [] }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: "浙江佑智母婴用品有限公司", font: "微软雅黑", size: 26, color: "1F4E79" })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 300 },
      children: [new TextRun({ text: "业务场景案例文档", font: "微软雅黑", size: 48, bold: true, color: "1F4E79" })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 200 },
      children: [
        new TextRun({
          text: "操作人按现网账号：黄佳驿 / 杨家勇 / 李玉龙 / 张文彬",
          font: "微软雅黑",
          size: 20,
          color: "666666",
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 120 },
      children: [new TextRun({ text: "流程以流程图展示（非步骤表格）", font: "微软雅黑", size: 20, color: "666666" })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 500 },
      children: [
        new TextRun({
          text: `模拟时间 ${payload.generatedAt.slice(0, 19).replace("T", " ")}  ·  通过 ${payload.summary.passed}/${payload.summary.total}`,
          font: "微软雅黑",
          size: 19,
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 120 },
      children: [new TextRun({ text: payload.note, font: "微软雅黑", size: 17, color: "888888" })],
    }),
    new Paragraph({ children: [new PageBreak()] }),
  );

  children.push(
    h1("一、账号与案例汇总"),
    p("本文件与《用户使用说明书》相互独立。操作人姓名取自当前系统账号："),
    p("业务：黄佳驿（sales）　包装：杨家勇（pack）　生产：李玉龙（machine）　仓库：张文彬（warehouse）"),
    p(`共模拟 ${payload.summary.total} 个场景，通过 ${payload.summary.passed} 个，失败 ${payload.summary.failed} 个。`),
  );

  const overview = shotFit(shotDir, "00-flow-overview.jpg", 540, 320);
  if (overview) {
    children.push(
      new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120 }, children: [overview] }),
      caption("图：主业务流程总览"),
    );
  }

  const summaryWidths = [600, 3200, 2200, 1500, 1500];
  children.push(
    new Table({
      width: { size: 9000, type: WidthType.DXA },
      columnWidths: summaryWidths,
      rows: [
        new TableRow({
          children: [
            cell("编号", summaryWidths[0], { header: true }),
            cell("场景", summaryWidths[1], { header: true }),
            cell("销售单号", summaryWidths[2], { header: true }),
            cell("终态", summaryWidths[3], { header: true }),
            cell("结果", summaryWidths[4], { header: true }),
          ],
        }),
        ...payload.cases.map(
          (c) =>
            new TableRow({
              children: [
                cell(c.id, summaryWidths[0]),
                cell(c.title, summaryWidths[1]),
                cell(c.orderNo || "—", summaryWidths[2]),
                cell(c.finalStatus || "—", summaryWidths[3]),
                cell(c.passed ? "通过" : "失败", summaryWidths[4], { ok: c.passed }),
              ],
            }),
        ),
      ],
    }),
    new Paragraph({ children: [new PageBreak()] }),
  );

  children.push(h1("二、分场景流程图与操作记录"));

  for (const c of payload.cases) {
    children.push(
      h2(`场景 ${c.id}：${c.title}`),
      p(`目的：${c.goal}`),
      p(`前置：${c.precondition}`),
      p(
        `结果：${c.passed ? "通过" : "失败"}` +
          (c.orderNo ? `  ·  单号 ${c.orderNo}` : "") +
          (c.finalStatus ? `  ·  状态 ${c.finalStatus}` : "") +
          (c.shipProgress ? `  ·  ${c.shipProgress}` : ""),
        { bold: true, color: c.passed ? "2E7D32" : "C62828" },
      ),
      p(`结论：${c.conclusion}`),
      p("操作流程图：", { bold: true }),
    );

    const flowName = `case-${c.id}.png`;
    // 按真实宽高比嵌入（宽约 720 的本地图），避免被拉变形
    const flowImg = shotFit(flowDir, flowName, 500, 720);
    if (flowImg) {
      children.push(
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 80 }, children: [flowImg] }),
        caption(`图 ${c.id}-1 场景流程图`),
      );
    } else {
      // 图片不可用时，用文档内步骤框流程图兜底
      children.push(...flowParagraphs(c.steps));
    }

    const shots = CASE_SHOTS[c.id] || [];
    for (const item of shots) {
      const image = shotFit(shotDir, item.file, 520, 360);
      if (!image) continue;
      children.push(
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 160 }, children: [image] }),
        caption(item.caption),
      );
    }

    children.push(new Paragraph({ children: [new PageBreak()] }));
  }

  children.push(
    h1("三、复现说明"),
    p("1. 案例在临时库模拟，不写入正式 data/factory.db。"),
    p("2. 重新模拟：npx tsx scripts/simulate-cases.ts"),
    p("3. 重新导出 Word：npx tsx scripts/build-cases-docx.ts"),
    p("4. 流程图按步骤纵向展示；界面插图仅作页面对照。"),
    p("5. 本文档不修改《用户使用说明书》。"),
  );

  const doc = new Document({
    creator: "佑智工厂 ERP",
    title: "业务场景案例文档",
    description: "各业务场景模拟操作流程图与结果（现网账号姓名）",
    sections: [
      {
        properties: {
          page: { margin: { top: 720, bottom: 720, left: 720, right: 720 } },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "D0D0D0", space: 8 } },
                children: [
                  new TextRun({
                    text: "佑智工厂 ERP · 业务场景案例文档（流程图版）",
                    font: "微软雅黑",
                    size: 16,
                    color: "888888",
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({ text: "第 ", font: "微软雅黑", size: 16 }),
                  new TextRun({ children: [PageNumber.CURRENT], font: "微软雅黑", size: 16 }),
                  new TextRun({ text: " 页", font: "微软雅黑", size: 16 }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  const buf = await Packer.toBuffer(doc);
  const tryWrite = (target: string) => {
    try {
      fs.writeFileSync(target, buf);
      console.log(`已生成: ${target}`);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`写入失败（可能正被打开）: ${target}`);
      console.warn(message);
      return false;
    }
  };
  if (!tryWrite(outPath)) {
    if (tryWrite(outPathSafe)) {
      console.warn("主文件被占用，已写到带时间戳副本；请关闭 Word 后删掉多余副本，只保留「业务场景案例文档.docx」。");
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
