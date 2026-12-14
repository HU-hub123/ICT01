import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "认知脚手架 · 把判断摊开成结构",
  description:
    "不给你标准答案，只把一次判断拆成可检查、可回放、可复盘的结构。",
  applicationName: "认知脚手架",
  icons: {
    icon: "/favicon.svg",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#f7f8fb",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              'try{var a=JSON.parse(localStorage.getItem("cs.v4.appearance")||"{}");var d=document.documentElement;if(["blue","huawei","night","custom"].indexOf(a.scheme)>=0)d.dataset.scheme=a.scheme;if(["scaffold","paper"].indexOf(a.style)>=0)d.dataset.style=a.style;if(a.scheme==="night")d.dataset.dark="true";}catch(e){}',
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
