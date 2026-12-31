import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import electron from "vite-plugin-electron/simple";
// 显式带 .ts 扩展名：Vite 未来主版本默认 configLoader: 'native'（Node 原生类型剥离，
// 遵循 ESM 显式扩展名解析规则）下无扩展名相对导入不再支持。
import { buildWebCsp } from "./src/security/csp.ts";
import { buildBootThemeScript } from "./src/bootstrap/boot-theme-script.ts";
import { applyDevHostThemeQuery } from "./src/bootstrap/dev-host-theme.ts";

// https://vite.dev/config/
// 默认模式（pnpm dev / pnpm build）只构建网页端；
// 使用 `--mode electron`（pnpm dev:electron / pnpm build:electron）时才接入 Electron 主进程。
const ROOT = path.resolve(import.meta.dirname, "../..");
const DIST_ELECTRON = path.join(ROOT, "dist-electron");
/** Electron 渲染器独立产物目录：与浏览器构建（base /）分开，避免互相覆盖。 */
const RENDERER_DIST = path.resolve(ROOT, "apps/web/dist-electron");
/** VSCode Webview 渲染器独立产物目录（VSCode 端骨架）：与浏览器/Electron 构建分开。 */
const RENDERER_DIST_VSCODE = path.resolve(ROOT, "apps/web/dist-vscode");
/** Android（Capacitor）渲染器独立产物目录：Capacitor 的 webDir 指向它。 */
const RENDERER_DIST_ANDROID = path.resolve(ROOT, "apps/web/dist-android");
/** WinForm（WebView2）渲染器独立产物目录：apps/winform 构建时复制到输出目录 web\。 */
const RENDERER_DIST_WINFORM = path.resolve(ROOT, "apps/web/dist-winform");
/** E2E 生产预览产物目录：仅供 tests/e2e-web 的 vite preview 使用，不进入任何发布产物。 */
const RENDERER_DIST_E2E = path.resolve(ROOT, "apps/web/dist-e2e");

type BuildTarget =
  | "auto"
  | "browser"
  | "electron"
  | "vscode"
  | "android"
  | "winform";
type PlatformFactoryName = Exclude<BuildTarget, "auto">;

/**
 * 生产产物只能包含共享浏览器工厂与当前目标平台工厂。开发服务器仍使用 `auto`
 * 以便 VSCode iframe / Electron 在同一个 dev server 中按运行时桥探测。
 */
function enforcePlatformHostBuildBoundary(
  target: PlatformFactoryName,
): Plugin {
  const expectedFactories = new Set<PlatformFactoryName>(["browser"]);
  if (target !== "browser") expectedFactories.add(target);
  const platformHostImplementations = new Map<
    PlatformFactoryName,
    readonly string[]
  >([
    ["browser", ["/apps/web/src/hosts/browser/AppHost.ts"]],
    ["electron", ["/apps/web/src/hosts/electron/electron-app-host.ts"]],
    ["vscode", ["/apps/web/src/hosts/vscode/vscode-app-host.ts"]],
    [
      "android",
      [
        "/apps/web/src/hosts/android/android-app-host.ts",
        "/apps/web/src/hosts/android/android-capabilities-probe.ts",
      ],
    ],
    ["winform", ["/apps/web/src/hosts/winform/winform-app-host.ts"]],
  ]);
  return {
    name: "mamep-enforce-platform-host-boundary",
    apply: "build",
    generateBundle(_options, bundle) {
      const factories = new Set<PlatformFactoryName>();
      const hostImplementations = new Set<string>();
      let containsCapacitor = false;
      for (const output of Object.values(bundle)) {
        if (output.type !== "chunk") continue;
        for (const moduleId of output.moduleIds) {
          const normalized = moduleId.replaceAll("\\", "/");
          const match =
            /\/apps\/web\/src\/hosts\/factories\/(browser|electron|vscode|android|winform)\.ts$/.exec(
              normalized,
            );
          if (match?.[1] !== undefined) {
            factories.add(match[1] as PlatformFactoryName);
          }
          if (normalized.includes("/node_modules/@capacitor/")) {
            containsCapacitor = true;
          }
          if (normalized.includes("/node_modules/.pnpm/@capacitor+")) {
            containsCapacitor = true;
          }
          for (const [owner, implementations] of platformHostImplementations) {
            if (implementations.some((entry) => normalized.endsWith(entry))) {
              hostImplementations.add(owner);
            }
          }
        }
      }

      const unexpected = [...factories].filter(
        (factory) => !expectedFactories.has(factory),
      );
      const missing = [...expectedFactories].filter(
        (factory) => !factories.has(factory),
      );
      if (unexpected.length > 0 || missing.length > 0) {
        this.error(
          `[platform-host-boundary] target=${target} factories=${[...factories].sort().join(",") || "none"} expected=${[...expectedFactories].sort().join(",")}`,
        );
      }
      const leakedHosts = [...hostImplementations].filter(
        (owner) => owner !== "browser" && owner !== target,
      );
      if (leakedHosts.length > 0) {
        this.error(
          `[platform-host-boundary] target=${target} includes foreign host implementations: ${leakedHosts.sort().join(",")}`,
        );
      }
      if (target !== "android" && containsCapacitor) {
        this.error(
          `[platform-host-boundary] target=${target} must not bundle @capacitor modules`,
        );
      }
    },
  };
}

/**
 * 向 index.html 的 `<head>` 注入两样东西（docs/TECH_DESIGN.md §22.1、§22.4）：
 *
 * 1. 生产构建的 CSP meta（仅 build）。Electron 生产模式用 loadFile(file://) 加载页面，
 *    file:// 请求不经过 webRequest headers，因此 CSP 必须在 HTML 内声明；dev 不注入以保 HMR。
 *    策略内容见 `src/security/csp.ts`（回归保护：`src/security/csp.test.ts`；含插件 Blob Worker 所需 worker-src）。
 * 2. 首屏主题前置脚本（dev 与 build 都注入，早于模块脚本执行，用于消除白帧；源码见
 *    `src/bootstrap/boot-theme-script.ts`）。其 SHA-256 与脚本源码同源计算后写入 CSP，不放宽为 unsafe-inline。
 *
 * generateBundle 阶段复核最终产物：若压缩器改写了内联脚本或 CSP 中缺少对应 hash，直接构建失败，
 * 避免「脚本与 hash 不一致」在浏览器中静默被拦截（白帧回归）。
 */
function injectBootHead(isBuild: boolean): Plugin {
  const bootScript = buildBootThemeScript();
  const bootScriptHash = `sha256-${createHash("sha256")
    .update(bootScript, "utf8")
    .digest("base64")}`;
  const csp = buildWebCsp([bootScriptHash]);
  const inlineScriptTag = `<script>${bootScript}</script>`;
  return {
    name: "mamep-inject-boot-head",
    transformIndexHtml(html) {
      const cspMeta = isBuild
        ? `\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`
        : "";
      return html.replace("<head>", `<head>${cspMeta}\n    ${inlineScriptTag}`);
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        if (!isBuild) return;
        for (const output of Object.values(bundle)) {
          if (output.type !== "asset" || !output.fileName.endsWith(".html")) {
            continue;
          }
          const source =
            typeof output.source === "string"
              ? output.source
              : new TextDecoder().decode(output.source);
          if (!source.includes(inlineScriptTag)) {
            this.error(
              `[boot-theme-script] ${output.fileName} 中的首屏主题脚本已被构建改写，与 CSP hash 不再一致`,
            );
          }
          if (!source.includes(`'${bootScriptHash}'`)) {
            this.error(
              `[boot-theme-script] ${output.fileName} 的 CSP 缺少首屏主题脚本 hash`,
            );
          }
        }
      },
    },
  };
}

/**
 * dev 专用：把 VSCode 开发 iframe 查询参数中的宿主主题写入根 `<html>`（见 `src/bootstrap/dev-host-theme.ts`），
 * 使开发模式的前置脚本与生产一致。`apply: "serve"`，生产构建不包含。
 */
function injectDevHostTheme(): Plugin {
  return {
    name: "mamep-dev-host-theme",
    apply: "serve",
    transformIndexHtml(html, ctx) {
      return applyDevHostThemeQuery(html, ctx.originalUrl);
    },
  };
}

/**
 * 代码分割（ToDoList「构建产物代码分割」）：四端渲染器共用本文件，一次生效
 * （浏览器 `dist/`、Electron `dist-electron/`、VSCode `dist-vscode/`、Android `dist-android/`）。
 *
 * 各端将完整 `react-dom` 放入独立 chunk。浏览器另外合并首屏共用的工作台图标和
 * 插件贡献读取模块，其余依赖由 rolldown 分割。分组不设置 `maxSize`，避免破坏类初始化顺序。
 * 浏览器请求数、传输量和交互时间由 `pnpm test:perf:production` 在实际产物上测量。
 *
 * ⚠️ 已实测的弯路（不得重走）：
 * - 自定义 `groups`（`react` / `antd` / `vendor` **加 `maxSize: 400 * 1024`**）会把
 *   **同一个 npm 包内部的循环依赖切到不同 chunk**，破坏模块初始化顺序 →
 *   Electron 生产构建整体白屏：`TypeError: Class extends value undefined is not a constructor or null`
 *   （出错点 `@ant-design/colors`：`Color` 基类与子类 `H` 被分到两个 chunk）。浏览器 dev
 *   不打包，e2e-web 跑了也发现不了（只有四端**生产构建**能暴露）。
 * - 改成「一个 npm 包一个 chunk」（`name` 函数）虽可运行，但 `antd` 单包即 **816 kB**，
 *   告警仍在；而 `antd` 再按目录/体积细分又会回到上面的循环依赖问题。
 * - 旧接口 `output.advancedChunks` 在 rolldown 1.x 已弃用（构建会打印弃用告警），
 *   对应非弃用形态是 `output.codeSplitting`。
 *
 * 因此：任何分包调整都必须用**产物级**手段验证（`pnpm build:electron` + Electron 启动看
 * 是否挂载 / `pnpm test:e2e:electron`、`pnpm test:e2e:vscode`），不能只看构建体积。
 * `scripts/quality/verify-web-bundle-budget.mjs` 已接入四端 Web 构建脚本，强制执行
 * 单 chunk ≤ 400 KiB、首屏 gzip ≤ 450 KiB。
 *
 * 平台宿主懒加载：`src/app/App.tsx` 只负责先渲染启动骨架，再动态加载共享组合根
 * `host-assembly.ts` / `platform-context.ts`；宿主工厂继续按平台动态加载，浏览器共用宿主
 * 不再进入首屏。注意口径：**入口 chunk 变小不等于首屏变小**（应用代码会重分入共享
 * chunk），评估首屏必须算「HTML + 入口 + modulepreload + CSS」。
 */

/**
 * 首屏与懒加载设备界面共用的细小模块：自动拆包会各占一个请求，合并到单个
 * 共享块（仅浏览器构建）。模块按精确路径列出，避免把同一包内部循环依赖拆开。
 */
const SHARED_RUNTIME_PATTERNS: readonly RegExp[] = [
  /\/antd\/es\/checkbox\/(?:Checkbox|Group|GroupContext|index|useBubbleLock)\.js$/,
  /\/antd\/es\/radio\/(?:index|radio|group|radioButton|context|style\/index)\.js$/,
  /\/antd\/es\/form\/(?:util\.js|hooks\/useForm\.js|validateMessagesContext\.js)$/,
  /\/antd\/es\/tooltip\/(?:index|util|PurePanel|style\/index|hook\/useMergedArrow)\.js$/,
  /\/antd\/es\/config-provider\/(?:index|MotionWrapper|PropWarning|hooks\/useConfig|hooks\/useTheme)\.js$/,
  /\/antd\/es\/locale\/(?:en_US|context|index|useLocale)\.js$/,
  /\/antd\/es\/modal\/locale\.js$/,
  /\/antd\/es\/(?:date-picker|time-picker|calendar)\/locale\/en_US\.js$/,
  /\/antd\/es\/_util\/(?:fallbackProp|placements|colors|motion|statusUtils|PurePanel|gapSize)\.js$/,
  /\/antd\/es\/_util\/hooks\/useAllowClear\.js$/,
  /\/antd\/es\/input\/(?:TextArea\.js|style\/textarea\.js|Input|utils|hooks\/useRemovePasswordTimeout)\.js$/,
  /\/antd\/es\/theme\/util\/(?:useResetIconStyle|genPresetColor)\.js$/,
  /\/antd\/es\/color-picker\/util\.js$/,
  /\/antd\/es\/style\/placementArrow\.js$/,
  /\/antd\/es\/style\/roundedArrow\.js$/,
  /\/antd\/es\/table\/TableMeasureRowContext\.js$/,
  /\/antd\/es\/form\/hooks\/useVariants\.js$/,
  /\/antd\/es\/select\/useIcons\.js$/,
  /\/@rc-component\/(?:checkbox|tooltip|input|tree|overflow)\/es\//,
  /\/@rc-component\/pagination\/es\/locale\/en_US\.js$/,
  /\/@rc-component\/picker\/es\/locale\/(?:common|en_US)\.js$/,
  /\/@rc-component\/util\/es\/mergeProps\.js$/,
  /\/@babel\/runtime\/helpers\/esm\/extends\.js$/,
  /\/@ant-design\/icons(?:-svg)?\/(?:es\/icons|lib\/asn)\/(?:Swap|Control|InfoCircle|Clear)Outlined\.js$/,
  /\/react-i18next\/dist\/es\/(?:i18nInstance|useTranslation|context|utils|defaults|unescape)\.js$/,
  /\/use-sync-external-store\/(?:shim\/index\.js|cjs\/use-sync-external-store-shim\.production\.js)$/,
  /\/antd\/es\/theme\/(?:getDesignToken|index)\.js$/,
  /\/antd\/es\/theme\/themes\/(?:compact\/(?:genCompactSizeMapToken|index)|dark\/(?:colorAlgorithm|colors|index))\.js$/,
  /\/ui-theme\/src\/menu-theme\.ts$/,
  /\/antd\/es\/badge\//,
  /\/antd\/es\/popover\//,
  /\/antd\/es\/_util\/getRenderPropValue\.js$/,
  /\/antd\/es\/checkbox\/style\/index\.js$/,
];

/** 浏览器构建的分组：先合并首屏共用模块，再输出 react-dom 独立块。 */
function codeSplittingGroups(buildTarget: BuildTarget) {
  return [
    // 浏览器首屏一起使用这三个插件贡献模块，共用一次请求。
    ...(buildTarget === "browser" ? [{
      name: "plugin-contributions",
      test: /[\\/]ui[\\/]src[\\/]features[\\/]plugin[\\/](theme-contributions|use-contributions|plugin-title)\.ts$/,
      includeDependenciesRecursively: false,
    }, {
      // 首屏通用图标一次下载，合并小请求与重复的压缩开销。
      name: "workbench-icons",
      test: /[\\/]@ant-design[\\/](?:icons[\\/]es[\\/]icons|icons-svg[\\/]lib[\\/]asn)[\\/](?:(?:Api|Check|CheckCircle|Close|CloseCircle|ColumnWidth|Copy|Database|Delete|Download|Down|Ellipsis|Export|FolderOpen|Left|LineChart|Message|Minus|More|Plus|Reload|Right|Search|Stop|Table|Undo|Up)Outlined|(?:Check|Close|Exclamation|Info)CircleFilled)\.js$/,
      includeDependenciesRecursively: false,
    }] : []),
    // 首屏与懒加载块共用的细小依赖会被自动拆成十几个 1–6 KiB 的请求；
    // 这里只把它们合并成一个共享块（不拆分同一包内部循环依赖，也不设
    // maxSize）。仅浏览器构建启用，其余端产物保持原分组。
    ...(buildTarget === "browser" ? [{
      name: "shared-runtime",
      test: (id: string) => {
        const path = id.replaceAll("\\", "/");
        return SHARED_RUNTIME_PATTERNS.some((pattern) =>
          pattern.test(path),
        );
      },
      includeDependenciesRecursively: false,
    }] : []),
    {
      name: "react-dom",
      test: /node_modules[\\/]react-dom[\\/]/,
    },
  ];
}

export default defineConfig(({ command, mode }) => {
  const isElectron = mode === "electron";
  // VSCode Webview 模式：产物独立目录（apps/web/dist-vscode），base "./" 供 asWebviewUri 相对解析。
  const isVscode = mode === "vscode";
  // Android（Capacitor）模式：产物独立目录（apps/web/dist-android），base "./" 供 WebViewAssetLoader 加载。
  const isAndroid = mode === "android";
  // WinForm（WebView2）模式：产物独立目录（apps/web/dist-winform），base "./" 供虚拟域名映射加载。
  const isWinform = mode === "winform";
  // E2E 构建：生产优化产物，但保留 dev-only 测试门控（mock 传输等），见 App.tsx。
  const isE2e = mode === "e2e";
  const isPlatformBuild = isElectron || isVscode || isAndroid || isWinform;
  const buildTarget: BuildTarget =
    command === "build"
      ? isElectron
        ? "electron"
        : isVscode
          ? "vscode"
          : isAndroid
            ? "android"
            : isWinform
              ? "winform"
              : "browser"
      : "auto";
  // 应用版本号取自根 package.json（三端共用版本），经 __APP_VERSION__ 注入，dev/build 均生效。
  const rootPkg = JSON.parse(
    readFileSync(path.resolve(ROOT, "package.json"), "utf-8"),
  ) as { version: string };

  // 各模式渲染器产物目录（浏览器沿用 Vite 默认 dist/；exactOptionalPropertyTypes 下按条件展开）。
  const rendererOutDir = isElectron
    ? RENDERER_DIST
    : isVscode
      ? RENDERER_DIST_VSCODE
      : isAndroid
        ? RENDERER_DIST_ANDROID
        : isWinform
          ? RENDERER_DIST_WINFORM
          : isE2e
            ? RENDERER_DIST_E2E
            : undefined;

  return {
    define: {
      __APP_VERSION__: JSON.stringify(rootPkg.version),
    },
    resolve: {
      alias:
        buildTarget === "auto"
          ? []
          : [
              {
                find: /^\.\.\/hosts\/factories\/loader$/,
                replacement: path.resolve(
                  import.meta.dirname,
                  `src/hosts/factories/loader.${buildTarget}.ts`,
                ),
              },
            ],
    },
    // Electron 生产模式经 loadFile(file://)、VSCode Webview 经 asWebviewUri 加载：必须相对路径。
    base: isPlatformBuild ? "./" : "/",
    build: {
      // 各平台渲染器独立产物目录，与浏览器构建（base /）分开。
      ...(rendererOutDir === undefined
        ? {}
        : { outDir: rendererOutDir, emptyOutDir: true }),
      // 平台共享 React DOM 分包，浏览器将首屏共用的插件贡献读取逻辑合并。
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: codeSplittingGroups(buildTarget),
          },
        },
      },
    },
    plugins: [
      react(),
      injectBootHead(command === "build"),
      injectDevHostTheme(),
      ...(buildTarget === "auto"
        ? []
        : [enforcePlatformHostBuildBoundary(buildTarget)]),
      ...(isElectron
        ? [
            electron({
              main: {
                // 主进程源码在 apps/electron/src/main/，产物输出到根 dist-electron/（根 package.json main 指向）。
                entry: path.resolve(
                  import.meta.dirname,
                  "../electron/src/main/main.ts",
                ),
                // 插件自动拉起 Electron 时默认以 vite root（apps/web）为 cwd，但应用入口
                // 在仓库根 package.json main（dist-electron/main.js），会导致 Electron 报
                // "Unable to find Electron app at ...apps\web" 并退出，其退出又经插件
                // process.exit 把 vite 一起带崩（退出码 1）。
                // 显式以仓库根为 cwd 启动（等价 pnpm start:electron 的 `electron .`；
                // VITE_DEV_SERVER_URL 由插件注入本进程环境、子进程自动继承）。
                onstart: async ({ startup }) => {
                  await startup(["."], { cwd: ROOT });
                },
                vite: {
                  define: { __APP_VERSION__: JSON.stringify(rootPkg.version) },
                  build: {
                    outDir: DIST_ELECTRON,
                  },
                },
              },
              preload: {
                input: path.resolve(
                  import.meta.dirname,
                  "../electron/src/preload/preload.ts",
                ),
                // 插件的首次启动实际由 preload 的 onstart 驱动（closeBundle 计数达到
                // 主+preload 总数后以最后一个 options 触发，simple API 默认给 preload
                // 装 defaultPreloadOnstart，会用默认 cwd=apps/web 启动而找不到应用）。
                // 与 main 一样显式以仓库根为 cwd 启动。
                onstart: async ({ startup }) => {
                  await startup(["."], { cwd: ROOT });
                },
                vite: {
                  define: { __APP_VERSION__: JSON.stringify(rootPkg.version) },
                  build: {
                    outDir: DIST_ELECTRON,
                    rolldownOptions: {
                      output: {
                        // sandbox 开启时 preload 必须为 CJS，且以 .js 扩展名输出（Electron 用 require 加载）。
                        format: "cjs",
                        entryFileNames: "[name].js",
                        codeSplitting: false,
                      },
                    },
                  },
                },
              },
            }),
          ]
        : []),
    ],
  };
});
