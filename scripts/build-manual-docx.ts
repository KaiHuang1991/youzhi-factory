/**
 * 生成带业务截图的 Word 使用说明书
 * 用法：npx tsx scripts/build-manual-docx.ts
 */
import fs from "fs";
import path from "path";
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
} from "docx";

const root = path.resolve(__dirname, "..");
const shotDir = path.join(root, "docs", "manual-screenshots");
const outPath = path.join(root, "docs", "佑智工厂ERP-用户使用说明书.docx");

function img(name: string) {
  const file = path.join(shotDir, name);
  if (!fs.existsSync(file)) throw new Error(`缺少截图: ${name}`);
  return fs.readFileSync(file);
}

function imageType(name: string): "png" | "jpg" {
  return name.toLowerCase().endsWith(".jpg") || name.toLowerCase().endsWith(".jpeg") ? "jpg" : "png";
}

function shot(name: string, width = 540, height = 304) {
  return new ImageRun({
    type: imageType(name),
    data: img(name),
    transformation: { width, height },
    altText: { title: name, description: name, name },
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
    spacing: { before: 280, after: 120 },
    children: [new TextRun({ text, bold: true, font: "微软雅黑", size: 26, color: "2E75B6" })],
  });
}

function h3(text: string) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_3,
    spacing: { before: 200, after: 100 },
    children: [new TextRun({ text, bold: true, font: "微软雅黑", size: 22, color: "404040" })],
  });
}

function p(...parts: (string | TextRun)[]) {
  const children = parts.map((part) =>
    typeof part === "string" ? new TextRun({ text: part, font: "微软雅黑", size: 21 }) : part,
  );
  return new Paragraph({
    spacing: { after: 120, line: 360 },
    children,
  });
}

function bold(text: string) {
  return new TextRun({ text, bold: true, font: "微软雅黑", size: 21 });
}

function caption(text: string) {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 80, after: 200 },
    children: [new TextRun({ text, font: "微软雅黑", size: 18, italics: true, color: "666666" })],
  });
}

function figure(name: string, captionText: string, width = 540, height = 304) {
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 120 },
      children: [shot(name, width, height)],
    }),
    caption(captionText),
  ];
}

function bullet(text: string) {
  return new Paragraph({
    spacing: { after: 80, line: 340 },
    indent: { left: 360 },
    children: [new TextRun({ text: `• ${text}`, font: "微软雅黑", size: 21 })],
  });
}

async function main() {
  const children: Paragraph[] = [];

  // 封面
  children.push(
    new Paragraph({ spacing: { before: 1200 }, children: [] }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: "浙江佑智母婴用品有限公司", font: "微软雅黑", size: 28, color: "1F4E79" })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 400 },
      children: [new TextRun({ text: "佑智工厂 ERP", font: "微软雅黑", size: 56, bold: true, color: "1F4E79" })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 200 },
      children: [new TextRun({ text: "用户使用说明书", font: "微软雅黑", size: 44, bold: true })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 200 },
      children: [new TextRun({ text: "业务开单 · 包装排单 · 生产入库 · 仓库出入库", font: "微软雅黑", size: 22, color: "666666" })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 800 },
      children: [new TextRun({ text: `版本 1.0  ·  ${new Date().toISOString().slice(0, 10)}`, font: "微软雅黑", size: 20 })],
    }),
    new Paragraph({ children: [new PageBreak()] }),
  );

  // 目录式导读
  children.push(
    h1("一、使用导读"),
    p("本说明书面向业务部、产品包装、生产部（一楼机器房）、仓库与管理员。截图均来自系统真实界面。"),
    p("推荐阅读顺序：先看「业务流程总览」→ 再按本部门章节操作 → 遇到异常时查阅「典型场景」与「权限边界」。"),
    h2("1.1 初始账号（上线后请改密）"),
    bullet("sales / 123456 — 业务部"),
    bullet("pack / 123456 — 产品包装"),
    bullet("machine / 123456 — 生产部"),
    bullet("warehouse / 123456 — 仓库"),
    bullet("admin / 123456 — 管理员"),
    bullet("lead / 123456 — 多部门主管（可切换身份）"),
    h2("1.2 销售单状态"),
    bullet("草稿 → 待三楼处理 →（可退回销售）→ 包装中/待入库 → 可发货/已包装入库 → 部分发货 → 全部发货 → 已关闭"),
    bullet("发货进度各部门一致，例如：「已送 12/24 箱」"),
    new Paragraph({ children: [new PageBreak()] }),
  );

  // 流程图
  children.push(
    h1("二、业务流程总览"),
    p("主线：业务开单提交 → 包装排单（占用/包装）→（缺配件时）一楼生产入库 → 仓库确认成品入库 → 业务申请发货 → 仓库确认出库 → 收款关单。"),
    ...figure("00-flow-overview.jpg", "图 2-1 业务流程总览（开单→排单→生产→入库→出库）", 560, 315),
    p(bold("旁路说明："), "业务可自行改单；可部分发货；未发货订单取消后会释放占用与本单池。包装不能驳回销售单。"),
    p(bold("注意："), "「再排单」功能已停用。缺箱时请在排单页继续安排包装（未排行可先填 0）。"),
    new Paragraph({ children: [new PageBreak()] }),
  );

  // 登录
  children.push(
    h1("三、登录系统"),
    p("打开系统地址后进入登录页，输入管理员分配的账号与密码，点击「登录」。"),
    ...figure("01-login.png", "图 3-1 登录页", 520, 320),
    bullet("多角色账号（如 lead）登录后可在页面切换当前部门身份。"),
    bullet("退出请点右上角「退出」。"),
    new Paragraph({ children: [new PageBreak()] }),
  );

  // 业务部
  children.push(
    h1("四、业务部操作"),
    h2("4.1 工作台"),
    p("登录后进入工作台，可查看草稿、待排单、可申请发货、待出库等待办，以及最新消息。"),
    ...figure("02-sales-home.png", "图 4-1 业务部工作台（待办与消息）", 540, 310),
    h2("4.2 销售单列表"),
    p("进入「销售单」：上方为未完成订单，下方为已完成订单。列表「发货进度」与其它部门显示一致。"),
    ...figure("03-sales-orders.png", "图 4-2 销售单列表（未完成 / 已完成）", 540, 310),
    h2("4.3 新建销售单"),
    p("点击「新建销售单」，填写客户、日期、联系人、地址，添加产品行（产品、颜色、箱数、单价、仓库）。"),
    bullet("「保存草稿」：仅业务可见，包装不能排单。"),
    bullet("「提交排单」：状态变为「待三楼处理」，包装收到消息。"),
    ...figure("04-sales-new-order.png", "图 4-3 新建销售单（保存草稿 / 提交排单）", 540, 300),
    h2("4.4 订单详情与申请发货"),
    p("打开已备齐的销售单，可查看发货进度、本单池、包装入库记录，并填写本次送货箱数后「提交发货申请」。"),
    bullet("不能超过「还可送」数量；仓库确认前可撤回申请。"),
    bullet("可先登记收款；全部发货后可关闭订单。"),
    bullet("未送货订单可删除（需填原因），系统自动释放占用。"),
    ...figure("05-sales-order-detail.png", "图 4-4 销售单详情（已包装入库、申请发货）", 540, 320),
    new Paragraph({ children: [new PageBreak()] }),
  );

  // 包装
  children.push(
    h1("五、产品包装操作"),
    h2("5.1 工作台"),
    p("包装工作台显示待分配/可包装、待排单、待入库、待出库，以及排单与入库相关消息。"),
    ...figure("06-pack-home.png", "图 5-1 包装工作台", 540, 300),
    h2("5.2 排单"),
    p("「排单」页分三块：① 未关联配件的成品；② 还需一楼生产的配件；③ 一楼配件进度条。"),
    bullet("先在产品物料管理维护用料，再分配配件，然后安排包装。"),
    bullet("每行填写：占用（锁公共库存）与实际生产（待包装入库箱数）。本轮不排的行填 0/0。"),
    bullet("配件未分配齐不能安排包装；单款齐了可先排该款。"),
    ...figure("07-pack-schedule.png", "图 5-2 排单页（关联 / 一楼待产 / 配件进度）", 540, 310),
    h2("5.3 产品物料管理"),
    p("为自制成品关联「每个成品需要多少配件」。外购成品可不关联。未关联时无法安排包装。"),
    ...figure("08-pack-bom.png", "图 5-3 产品物料关联", 540, 300),
    h2("5.4 配件库存"),
    p("查看配件现存、占用、可用；一楼入库后在此增加。右侧「入库记录」点开后侧栏角标才会消失。"),
    ...figure("09-pack-parts-stock.png", "图 5-4 配件库存与入库记录", 540, 300),
    new Paragraph({ children: [new PageBreak()] }),
  );

  // 生产部
  children.push(
    h1("六、生产部（一楼）操作"),
    h2("6.1 待生产"),
    p("包装下达排单后出现在「待生产」。先看配件汇总，再确认接单；确认后进入待入库。"),
    bullet("接单前包装可改/删排单；接单后不可再改。"),
    ...figure("10-machine-queue.png", "图 6-1 待生产（配件汇总与排单）", 540, 300),
    h2("6.2 入库完成"),
    p("配件全部入库后的生产单在此归档，可打开查看。"),
    ...figure("11-machine-finished.png", "图 6-2 入库完成列表", 540, 280),
    h2("6.3 配件入库（日常报工）"),
    p("除跟单入库外，可在「配件入库」直接录入配件与数量，「确认入库」后库存立即增加。"),
    ...figure("12-machine-parts-inbound.png", "图 6-3 配件入库与库存", 540, 310),
    new Paragraph({ children: [new PageBreak()] }),
  );

  // 仓库
  children.push(
    h1("七、仓库操作"),
    h2("7.1 待入库（包装成品）"),
    p("包装安排后生成入库单。上方「待确认入库」确认后：本单份额进本单池，超出部分进公共库存。"),
    bullet("仓库不能自行开包装入库单。"),
    ...figure("13-wh-inbound.png", "图 7-1 待入库 / 已入库记录", 540, 310),
    h2("7.2 出库送货"),
    p("业务提交发货申请后，仓库在此确认或驳回。确认后才扣减占用/本单池并增加已送箱数。"),
    ...figure("14-wh-outbound.png", "图 7-2 出库送货（待确认申请与出库记录）", 540, 300),
    h2("7.3 库存查询"),
    p("成品库存说明：仓库库存含公共库存与本单已入库；占用含订单预留与本单池；可用 ≈ 公共库存 − 预留。点「改」只改公共库存。"),
    ...figure("15-wh-stock.png", "图 7-3 成品库存查询", 540, 300),
    h2("7.4 占用中"),
    p("查看各销售单占用剩余与本单池；可将慢单占用/本单池调度给急单（销售/仓库可操作）。"),
    ...figure("16-wh-reservations.png", "图 7-4 占用中（本单池与需求对照）", 540, 300),
    new Paragraph({ children: [new PageBreak()] }),
  );

  // 场景与权限
  children.push(
    h1("八、典型场景速查"),
    h3("场景 A：库存够，直接发货"),
    bullet("业务提交 → 包装全部占用（生产填 0）→ 业务申请发货 → 仓库确认出库。"),
    h3("场景 B：库存不够，需包装"),
    bullet("分配配件 → 占用+安排包装 → 仓库确认入库进本单池 → 可先发占用部分，再发本单池。"),
    h3("场景 C：配件不够"),
    bullet("一楼生产/报工入库 → 包装再分配 → 再安排包装。"),
    h3("场景 D：部分发货 / 驳回"),
    bullet("只申请已就绪箱数；业务改单后再提交；仓库驳回发货后业务可再申请。"),
    h3("场景 E：取消未发货单"),
    bullet("业务删除并填原因 → 释放占用、本单池退回公共库存、配件退回。"),
    h1("九、权限边界"),
    bullet("开单/收款/关单/申请发货：业务"),
    bullet("排单/分配配件/BOM：包装"),
    bullet("接单/配件入库：生产部"),
    bullet("成品入库确认/出库确认/退货：仓库"),
    p("跨部门操作会被系统拒绝并提示原因。"),
    h1("十、日常注意"),
    bullet("先看消息与工作台待办，再进对应列表操作。"),
    bullet("箱数口径统一；占用只锁定，确认出库才扣库存并计已送。"),
    bullet("本单池优先本单；自制成品必须维护 BOM。"),
    bullet("不要共用账号；离职请管理员停用。"),
  );

  const doc = new Document({
    creator: "佑智工厂 ERP",
    title: "佑智工厂 ERP 用户使用说明书",
    description: "业务开单、包装排单、生产入库、仓库出入库操作说明（含界面截图）",
    styles: {
      default: {
        document: {
          styles: [{ id: "Normal", run: { font: "微软雅黑", size: 21 } }],
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            margin: { top: 720, bottom: 720, left: 720, right: 720 },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: "佑智工厂 ERP · 用户使用说明书",
                    font: "微软雅黑",
                    size: 16,
                    color: "888888",
                  }),
                ],
                border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "D0D0D0", space: 8 } },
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
  fs.writeFileSync(outPath, buf);
  console.log(`已生成: ${outPath}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
