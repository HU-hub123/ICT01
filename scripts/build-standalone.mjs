import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "dist-share");
fs.mkdirSync(outDir, { recursive: true });

function resolveSource(base) {
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(`找不到模块：${base}`);
  return found;
}

const result = await build({
  entryPoints: [path.join(root, "standalone/main.tsx")],
  bundle: true,
  write: false,
  outdir: outDir,
  entryNames: "bundle",
  assetNames: "assets/[name]-[hash]",
  platform: "browser",
  target: ["es2020"],
  jsx: "automatic",
  minify: true,
  legalComments: "none",
  loader: {
    ".css": "css",
    ".svg": "dataurl",
    ".png": "dataurl",
  },
  define: {
    "process.env.NODE_ENV": '"production"',
  },
  plugins: [
    {
      name: "scaffold-aliases",
      setup(build) {
        build.onResolve({ filter: /^@\/lib\/llm$/ }, () => ({
          path: path.join(root, "lib/llm.standalone.ts"),
        }));
        build.onResolve({ filter: /^@\// }, (args) => ({
          path: resolveSource(path.join(root, args.path.slice(2))),
        }));
      },
    },
  ],
});

const js = result.outputFiles.find((file) => file.path.endsWith(".js"));
const css = result.outputFiles.find((file) => file.path.endsWith(".css"));
if (!js) throw new Error("没有生成 JS");
const script = js.text.replace(/<\/script/gi, "<\\/script");
const style = css ? css.text : "";

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="color-scheme" content="light" />
<meta name="description" content="认知脚手架分享版：把一次判断摊成可检查、可复盘的结构。单文件 HTML，数据只存在本机浏览器。" />
<title>认知脚手架 · 把判断摊开成结构</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%234d6bfe'/%3E%3Cpath d='M9 21V11h6a4 4 0 0 1 0 8H9' stroke='white' stroke-width='2.4' fill='none'/%3E%3C/svg%3E" />
<style>${style}</style>
</head>
<body>
<div id="app"></div>
<script>${script}</script>
</body>
</html>
`;

const target = path.join(outDir, "认知脚手架-分享版.html");
fs.writeFileSync(target, html, "utf8");
fs.writeFileSync(path.join(outDir, "认知脚手架-分享版-v1.0.html"), html, "utf8");
fs.writeFileSync(path.join(outDir, "index.html"), html, "utf8");
console.log(
  `share build: ${target} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`,
);
