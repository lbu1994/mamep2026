/**
 * 首屏偏好（主题 / 语言）应用时序 e2e（mockTransport=1，浏览器端）。
 *
 * 偏好的事实源是工作区（`workspace.preferences.theme / themePrimary / language`），
 * 由宿主仓储异步加载。`main.tsx` 在首屏渲染前使用 `mamep:preferences` 启动缓存
 * hydrate store、i18n 与 `<html>` 标记。
 *
 * 验证：切暗色 + 中文 → 等自动保存 → reload；首帧渲染时标记即为已保存值，
 * 且主题标记序列中**不出现** `light`（无明亮 → 暗色跳变）。
 *
 * 模块前置（`<head>` 主题脚本，见 `apps/web/src/bootstrap/boot-theme-script.ts`）：应用模块失败或延迟时，
 * `<html data-mamep-theme>` 与画布背景仍是缓存的深色，且 CSP 不拦截内联脚本。
 *
 * 全程无 console 错误。
 */
import { waitForAutosave } from "../helpers/autosave";
import { expect, test, type Page } from "../helpers/test";

const BASE_URL = "http://localhost:5173/?mockTransport=1";
/** 首屏偏好缓存键（与 `apps/web/src/bootstrap/boot-preferences.ts` 同源）。 */
const CACHE_KEY = "mamep:preferences";

/** 记录器写入 `window.__mamepBoot` 的结构。 */
test.use({ locale: "en-US", colorScheme: "light" });

interface BootRecord {
  marked: boolean;
  themeAtFirstRender: string | null;
  langAtFirstRender: string | null;
  themeSequence: Array<string | null>;
  langSequence: Array<string | null>;
}

async function openApp(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });
  await page.goto(BASE_URL);
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  return errors;
}

/** 打开 设置模态框。 */
async function openSettings(page: Page): Promise<void> {
  await page
    .getByRole("button", { name: "Settings", exact: true })
    .evaluate((el) => (el as HTMLElement).click());
  await expect(page.locator(".settings-modal:visible")).toHaveCount(1);
}

/** 关闭 设置模态框（等离场动画结束，避免后续点击落在仍在收起的遮罩上）。 */
async function closeSettings(page: Page): Promise<void> {
  await page.locator(".settings-modal .ant-modal-close").first().click();
  await expect(
    page.locator(".settings-modal"),
  ).toBeHidden();
}

/** 在设置的外观页签切换到深色主题。 */
async function selectDarkTheme(page: Page): Promise<void> {
  await page
    .locator(".settings-modal .ant-segmented-item-label")
    .filter({ hasText: "Dark" })
    .first()
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-mamep-theme", "dark");
}

/** 在 Settings 内切到中文（当前显示 English 的语言下拉）。 */
async function selectChinese(page: Page): Promise<void> {
  await page
    .locator(".settings-modal .ant-select")
    .filter({ hasText: "English" })
    .first()
    .click();
  await page
    .locator(".ant-select-dropdown:visible .ant-select-item-option")
    .filter({ hasText: "中文" })
    .first()
    .click();
}

/**
 * 注册首屏记录器（addInitScript：本次及后续导航的文档创建时执行）。
 * 记录两类事实：
 * - `themeSequence` / `langSequence`：`<html>` 上两个标记的变化序列（可看出是否出现过明亮）；
 * - `themeAtFirstRender` / `langAtFirstRender`：`#root` 首次出现子节点那一刻的标记值
 * （= 首帧渲染时的状态，即用户看到的「首屏」）。
 */
async function installBootRecorder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const record: BootRecord = {
      marked: false,
      themeAtFirstRender: null,
      langAtFirstRender: null,
      themeSequence: [],
      langSequence: [],
    };
    (window as unknown as { __mamepBoot: BootRecord }).__mamepBoot = record;

    const start = (): void => {
      const html = document.documentElement;
      if (html === null) {
        setTimeout(start, 0);
        return;
      }
      record.themeSequence.push(html.getAttribute("data-mamep-theme"));
      record.langSequence.push(html.lang);
      new MutationObserver(() => {
        const theme = html.getAttribute("data-mamep-theme");
        if (record.themeSequence[record.themeSequence.length - 1] !== theme) {
          record.themeSequence.push(theme);
        }
        if (record.langSequence[record.langSequence.length - 1] !== html.lang) {
          record.langSequence.push(html.lang);
        }
      }).observe(html, {
        attributes: true,
        attributeFilter: ["data-mamep-theme", "lang"],
      });

      const watchRoot = (): void => {
        const root = document.getElementById("root");
        if (root === null) return;
        const mark = (): void => {
          if (record.marked || root.childElementCount === 0) return;
          record.marked = true;
          record.themeAtFirstRender = html.getAttribute("data-mamep-theme");
          record.langAtFirstRender = html.lang;
        };
        mark();
        new MutationObserver(mark).observe(root, { childList: true });
      };
      watchRoot();
      // `#root` 在 document_start 尚未解析出来，靠文档级观察等待其出现。
      new MutationObserver(watchRoot).observe(document, {
        childList: true,
        subtree: true,
      });
    };
    start();
  });
}

function readBootRecord(page: Page): Promise<BootRecord> {
  return page.evaluate(
    () => (window as unknown as { __mamepBoot: BootRecord }).__mamepBoot,
  );
}

test("刷新后首帧渲染即已保存的主题 / 语言（无 FOUC）", async ({ page }) => {
  const errors = await openApp(page);
  await openSettings(page);
  await selectDarkTheme(page);
  await selectChinese(page);
  await closeSettings(page);
  // 偏好同时写入工作区（IndexedDB）。未等自动保存就 reload，工作区会恢复旧语言
  // 并覆盖启动缓存里的新值，导致刷新后仍是旧语言（时序相关偶发失败）。
  await waitForAutosave(page);

  await installBootRecorder(page);
  await page.reload();
  // 中文界面 + 已连接（mock）：确认应用已就绪（此刻早已是「已保存偏好」）。
  // 限定应用顶栏：表格工具栏同样是 <header>（role=banner），按 role 全局定位会
  // 在表格挂载后命中两个元素而 strict mode 失败。
  await expect(page.locator(".mamep-header")).toContainText("已连接", {
    timeout: 15000,
  });

  const record = await readBootRecord(page);
  // 首帧渲染时标记已是已保存偏好。
  expect(record.themeAtFirstRender).toBe("dark");
  expect(record.langAtFirstRender).toBe("zh-CN");
  // 全程未出现过「明亮」主题标记（无 明亮 → 暗色 跳变）。
  expect(record.themeSequence).not.toContain("light");
  expect(record.langSequence).not.toContain("en-US");

  // 首屏偏好缓存已写入（供下次刷新同步读取）。
  const cached = await page.evaluate((key) => localStorage.getItem(key), CACHE_KEY);
  expect(cached).not.toBeNull();
  expect(JSON.parse(String(cached))).toMatchObject({
    theme: "dark",
    language: "zh-CN",
    themePrimary: null,
  });

  expect(errors).toEqual([]);
});

test("first visit uses the browser locale and color scheme", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`PAGEERROR: ${String(error)}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`CONSOLE: ${message.text()}`);
  });
  await installBootRecorder(page);
  await page.goto(BASE_URL);
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });

  const record = await readBootRecord(page);
  // 无缓存时同样在首屏渲染前应用默认偏好（而非留空 / 沿用 index.html 的 en）。
  expect(record.themeAtFirstRender).toBe("light");
  expect(record.langAtFirstRender).toBe("en-US");
  expect(errors).toEqual([]);
});

test.describe("first visit in Simplified Chinese", () => {
  test.use({ locale: "zh-CN", colorScheme: "dark" });

  test("keeps Auto through a system switch and reload", async ({ page }) => {
    await installBootRecorder(page);
    await page.goto(BASE_URL);
    await expect(page.locator(".mamep-header")).toContainText("已连接");
    const first = await readBootRecord(page);
    expect(first.themeAtFirstRender).toBe("dark");
    expect(first.langAtFirstRender).toBe("zh-CN");
    expect(first.themeSequence).not.toContain("light");
    await waitForAutosave(page);
    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).toHaveAttribute("data-mamep-theme", "light");
    const cache = await page.evaluate((key) => localStorage.getItem(key), CACHE_KEY);
    expect(JSON.parse(String(cache))).toMatchObject({ theme: "auto", language: "zh-CN" });
    await page.reload();
    await expect(page.locator(".mamep-header")).toContainText("已连接");
    expect((await readBootRecord(page)).themeAtFirstRender).toBe("light");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-mamep-theme", "dark");
  });
});

test("fixed mode ignores system changes and Auto restores the current scheme", async ({ page }) => {
  const errors = await openApp(page);
  const html = page.locator("html");
  await page.keyboard.press("Control+Alt+t");
  await expect(html).toHaveAttribute("data-mamep-theme", "dark");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.emulateMedia({ colorScheme: "light" });
  await openSettings(page);
  await expect(html).toHaveAttribute("data-mamep-theme", "dark");
  const modal = page.locator(".settings-modal");
  await modal.getByText("Auto", { exact: true }).click();
  await expect(html).toHaveAttribute("data-mamep-theme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(html).toHaveAttribute("data-mamep-theme", "dark");
  await modal.getByText("Light", { exact: true }).click();
  await expect(html).toHaveAttribute("data-mamep-theme", "light");
  expect(errors).toEqual([]);
});

test("a saved workspace survives a locale change until explicit reset", async ({ page }) => {
  const errors = await openApp(page);
  await openSettings(page);
  await selectDarkTheme(page);
  await waitForAutosave(page);
  await page.evaluate((key) => localStorage.removeItem(key), CACHE_KEY);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "language", { get: () => "zh-SG" });
  });
  await page.reload();
  const html = page.locator("html");
  await expect(page.locator(".mamep-header")).toContainText("Online", { timeout: 15000 });
  await expect(html).toHaveAttribute("lang", "en-US");
  await expect(html).toHaveAttribute("data-mamep-theme", "dark");
  await openSettings(page);
  const modal = page.locator(".settings-modal");
  await modal.getByRole("tab", { name: "Workspace", exact: true }).click();
  await modal.getByRole("button", { name: "Reset Workspace", exact: true }).click();
  await modal.locator(".ant-popconfirm").getByRole("button", { name: "Reset", exact: true }).click();
  await expect(html).toHaveAttribute("lang", "zh-CN");
  await expect(html).toHaveAttribute("data-mamep-theme", "light");
  await waitForAutosave(page);
  await page.reload();
  await expect(page.locator(".mamep-header")).toContainText("已连接");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(html).toHaveAttribute("data-mamep-theme", "dark");
  expect(errors).toEqual([]);
});

/** 应用模块脚本（生产构建的 `/assets/*.js`）；CSS 不在此列，保持样式可用。 */
const APP_MODULE_URL = /\/assets\/[^?]*\.js(\?.*)?$/;
/** `#141b23`（`--mamep-bg-app` 暗色）的 computed 形式。 */
const DARK_APP_BACKGROUND = "rgb(20, 27, 35)";

test("模块脚本失败：前置脚本仍按缓存画出深色画布（无白帧）", async ({ page }) => {
  await openApp(page);
  await openSettings(page);
  await selectDarkTheme(page);
  await closeSettings(page);

  // 缓存已写入；之后阻断应用模块，模拟模块下载/执行失败。
  await page.route(APP_MODULE_URL, (route) => route.abort());
  const cspViolations: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy|Refused to execute inline script/i.test(message.text())) {
      cspViolations.push(message.text());
    }
  });
  await page.goto(BASE_URL);

  // React 从未挂载，但 <head> 的前置脚本已经同步设置了主题并驱动 CSS 变量。
  await expect(page.locator("html")).toHaveAttribute("data-mamep-theme", "dark");
  await expect
    .poll(() =>
      page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    )
    .toBe(DARK_APP_BACKGROUND);
  expect(await page.locator("#root").evaluate((el) => el.childElementCount)).toBe(0);
  // 内联脚本哈希授权有效：不得出现 CSP 拦截。
  expect(cspViolations).toEqual([]);
});

test("慢网络：模块延迟加载期间首帧已是缓存的深色主题", async ({ page }) => {
  await openApp(page);
  await openSettings(page);
  await selectDarkTheme(page);
  await closeSettings(page);

  // 延迟应用模块 3 秒，观察「模块尚未执行」这一窗口。
  await page.route(APP_MODULE_URL, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    await route.continue();
  });
  await page.goto(BASE_URL, { waitUntil: "commit" });

  await expect(page.locator("html")).toHaveAttribute("data-mamep-theme", "dark");
  expect(await page.locator("#root").evaluate((el) => el.childElementCount)).toBe(0);
  await expect
    .poll(() =>
      page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    )
    .toBe(DARK_APP_BACKGROUND);

  // 模块最终加载后应用正常就绪，且首帧标记与缓存一致。
  await expect(page.locator(".ant-layout-header")).toContainText("Online", {
    timeout: 15000,
  });
  await expect(page.locator("html")).toHaveAttribute("data-mamep-theme", "dark");
});
