#!/usr/bin/env node
/**
 * 应用图标生成脚本：assets/icons/AppIcon.svg（单一事实源）→ 各端打包所需格式。
 *
 *   - Web 标签页和 VSCode 面板使用 SVG，扩展市场使用 256×256 PNG。
 *   - Electron 与 WinForm 的程序和窗口共用 ICO。保留圆角外的透明区域。
 *   - Android 生成五档密度的普通、圆形和自适应启动图标。
 *   - ICO 为容器格式：6 字节头 + 16 字节×N 目录项 + 各尺寸 PNG 数据
 *     （Vista+ 支持 PNG 压缩条目；width/height 0 表示 256），纯 Node 封装，无额外图像依赖。
 *   - 运行：node scripts/build/generate-icons.mjs
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SRC = path.join(ROOT, "assets", "icons", "AppIcon.svg");
const VSCODE_ICON = path.join(ROOT, "apps", "vscode-extension", "icon.png");
const ELECTRON_ICO = path.join(ROOT, "assets", "icons", "icon.ico");

const svg = await readFile(SRC);
const background = /<rect\b[^>]*\bfill="(#[0-9a-f]{6})"/i.exec(svg.toString("utf8"))?.[1];
if (!background) throw new Error("AppIcon.svg 缺少图标底色");

// 1. Web 标签页、VSCode 面板与扩展市场。
await writeFile(path.join(ROOT, "apps/web/public/favicon.svg"), svg);
await mkdir(path.dirname(VSCODE_ICON), { recursive: true });
await sharp(svg).resize(256, 256).png().toFile(VSCODE_ICON);

// 2. Electron 与 WinForm：多尺寸 PNG → ICO（16/24/32/48/64/128/256）
const sizes = [16, 24, 32, 48, 64, 128, 256];
const pngs = await Promise.all(
  sizes.map(async (size) => ({
    size,
    data: await sharp(svg)
      .resize(size, size)
      .png()
      .toBuffer(),
  })),
);

/** 组装 PNG 压缩 ICO（容器封装，Vista+ 原生支持）。 */
function buildIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(entries.length, 4); // image count
  const dir = Buffer.alloc(16 * entries.length);
  let offset = 6 + 16 * entries.length;
  const blobs = [];
  entries.forEach(({ size, data }, i) => {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0); // width (0 = 256)
    entry.writeUInt8(size >= 256 ? 0 : size, 1); // height
    entry.writeUInt8(0, 2); // palette
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bit count
    entry.writeUInt32LE(data.length, 8); // bytes in resource
    entry.writeUInt32LE(offset, 12); // image data offset
    dir.set(entry, i * 16);
    blobs.push(data);
    offset += data.length;
  });
  return Buffer.concat([header, dir, ...blobs]);
}

await mkdir(path.dirname(ELECTRON_ICO), { recursive: true });
await writeFile(ELECTRON_ICO, buildIco(pngs));

// 3. Android 的圆形和自适应图标由系统遮罩裁切，外侧补齐同色背景。
const ANDROID_RES = path.join(
  ROOT,
  "apps",
  "android",
  "android",
  "app",
  "src",
  "main",
  "res",
);
const ANDROID_BACKGROUND_XML = path.join(
  ANDROID_RES,
  "values",
  "ic_launcher_background.xml",
);
/** 圆形图标保留底部三个按键。 */
const ROUND_CONTENT_RATIO = 0.76;
/** 自适应前景中图形占画布的比例（须 < 安全区 61%）。 */
const FOREGROUND_CONTENT_RATIO = 0.55;
/** Android 各密度目录与对应像素尺寸（legacy 48dp 网格 / 自适应 108dp 网格）。 */
const ANDROID_DENSITIES = [
  { dir: "mipmap-mdpi", legacy: 48, foreground: 108 },
  { dir: "mipmap-hdpi", legacy: 72, foreground: 162 },
  { dir: "mipmap-xhdpi", legacy: 96, foreground: 216 },
  { dir: "mipmap-xxhdpi", legacy: 144, foreground: 324 },
  { dir: "mipmap-xxxhdpi", legacy: 192, foreground: 432 },
];

/** 圆形遮罩（用于 `ic_launcher_round` 的 `dest-in` 合成）。 */
function circleMask(size) {
  const radius = size / 2;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">` +
      `<circle cx="${radius}" cy="${radius}" r="${radius}" fill="#ffffff"/></svg>`,
  );
}

/** 自适应前景在透明画布中居中，背景另由系统填充。 */
async function centeredIcon(size, ratio) {
  const edge = Math.round(size * ratio);
  const content = await sharp(svg).resize(edge, edge).png().toBuffer();
  return sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: "transparent",
    },
  })
    .composite([{ input: content, gravity: "center" }])
    .png()
    .toBuffer();
}

for (const { dir, legacy, foreground } of ANDROID_DENSITIES) {
  const outDir = path.join(ANDROID_RES, dir);
  await mkdir(outDir, { recursive: true });
  await sharp(svg).resize(legacy, legacy).png().toFile(path.join(outDir, "ic_launcher.png"));
  await sharp(await centeredIcon(legacy, ROUND_CONTENT_RATIO))
    .flatten({ background })
    .ensureAlpha()
    .composite([{ input: circleMask(legacy), blend: "dest-in" }])
    .png()
    .toFile(path.join(outDir, "ic_launcher_round.png"));
  await writeFile(
    path.join(outDir, "ic_launcher_foreground.png"),
    await centeredIcon(foreground, FOREGROUND_CONTENT_RATIO),
  );
}

// 自适应图标背景色（取自源 SVG，避免手改漂移）。
await mkdir(path.dirname(ANDROID_BACKGROUND_XML), { recursive: true });
await writeFile(
  ANDROID_BACKGROUND_XML,
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${background}</color>\n</resources>\n`,
);

console.log(
  `[generate-icons] VSCode: ${path.relative(ROOT, VSCODE_ICON)}\n` +
    `[generate-icons] Electron / WinForm: ${path.relative(ROOT, ELECTRON_ICO)}\n` +
    `[generate-icons] Android: ${ANDROID_DENSITIES.length} 个密度 × ` +
    `ic_launcher / ic_launcher_round / ic_launcher_foreground（背景 ${background}）`,
);

const vstat = (await import("node:fs/promises")).stat;
const [vs, es] = await Promise.all([vstat(VSCODE_ICON), vstat(ELECTRON_ICO)]);
console.log(
  `[generate-icons] done -> ${VSCODE_ICON} (${(vs.size / 1024).toFixed(1)} KB)`,
);
console.log(
  `[generate-icons] done -> ${ELECTRON_ICO} (${(es.size / 1024).toFixed(1)} KB, ${sizes.join("/")})`,
);
