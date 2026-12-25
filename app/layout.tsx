import type { Metadata } from "next";
import { HolidayRuntime } from "@/components/holiday-theme";
import { resolveTheme } from "@/lib/holiday";
import { readThemeChoice } from "@/lib/store";
import "./globals.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "佑智母婴",
  description: "浙江佑智母婴用品有限公司订单、排单、生产与仓库",
  icons: { icon: "/logo.png" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const choice = readThemeChoice();
  const holiday = resolveTheme(choice);
  return (
    <html lang="zh-CN" data-holiday={holiday?.id}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          href="https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;600;700&family=Nunito:wght@600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <HolidayRuntime initial={holiday} initialChoice={choice} />
        {children}
      </body>
    </html>
  );
}

