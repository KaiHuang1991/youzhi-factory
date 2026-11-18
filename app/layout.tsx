import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "佑智母婴 · 订单排产",
  description: "浙江佑智母婴用品有限公司订单、排单、生产与仓库",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
