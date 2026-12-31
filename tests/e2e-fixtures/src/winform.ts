import {
  chromium,
  expect,
  test as base,
  type Browser,
  type Page,
} from "@playwright/test";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const executable = path.resolve(
  import.meta.dirname,
  "../../../apps/winform/bin/Release/net481/Mamep2026.exe",
);
const productionUrl = "https://mamep.local/index.html";

function environment(directory: string) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !/^(MAMEP_WINFORM_|WEBVIEW2_)/i.test(name),
    ),
  );
  return {
    ...env,
    WEBVIEW2_USER_DATA_FOLDER: directory,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
      "--remote-debugging-port=0 --lang=en-US",
  };
}

class WinForm {
  private child?: ChildProcess;
  private browser?: Browser;
  page?: Page;
  readonly errors: string[] = [];
  readonly profile: string;

  constructor(profile: string) {
    this.profile = profile;
  }

  async launch() {
    const activePort = path.join(
      this.profile,
      "EBWebView",
      "DevToolsActivePort",
    );
    await rm(activePort, { force: true });
    const child = spawn(executable, [], {
      cwd: this.profile,
      env: environment(this.profile),
      stdio: "ignore",
    });
    this.child = child;
    await new Promise<void>((resolve, reject) => {
      child.once("error", reject);
      child.once("spawn", resolve);
    });
    // Only attach to the runtime that wrote its endpoint in this test's profile.
    let endpoint = "";
    await expect(async () => {
      expect(
        child.exitCode,
        "WinForm exited before WebView2 started",
      ).toBeNull();
      const [port, route] = (await readFile(activePort, "utf8"))
        .trim()
        .split(/\r?\n/);
      expect(port).toMatch(/^\d+$/);
      expect(route).toMatch(/^\/devtools\/browser\/[\da-f-]+$/i);
      endpoint = `ws://127.0.0.1:${port}${route}`;
    }).toPass({ timeout: 15000 });
    const browser = await chromium.connectOverCDP(endpoint, { timeout: 10000 });
    this.browser = browser;
    const context = browser.contexts()[0];
    if (!context) throw new Error("Missing WebView2 context");
    context.on("console", (message) => {
      if (message.type() === "error") this.errors.push(message.text());
    });
    context.on("weberror", (error) => this.errors.push(error.error().message));
    const page =
      context.pages()[0] ??
      (await context.waitForEvent("page", { timeout: 10000 }));
    this.page = page;
    page.setDefaultTimeout(10000);
    await expect(page).toHaveURL(productionUrl, { timeout: 15000 });
    // Keep WebView2's native viewport so iframe hit testing uses the window's coordinates.
    await page.bringToFront();
    await expect(page.locator(".register-table-tabs")).toBeVisible({
      timeout: 15000,
    });
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            performance.getEntriesByName("mamep:startup:plugins-settled")
              .length,
        ),
      )
      .toBeGreaterThan(0);
    await expect(
      page.getByRole("dialog", { name: /^(Connection Settings|连接设置)$/ }),
    ).toBeVisible({ timeout: 15000 });
    return page;
  }

  async close() {
    const child = this.child;
    if (!child?.pid) return;
    try {
      if (child.exitCode === null && child.signalCode === null) {
        // Windows may select the foreground simulation form as MainWindow.
        const simulation = this.page
          ?.context()
          .pages()
          .find((page) => page.url() === productionUrl + "?simulation=1");
        const closeWindow = () =>
          promisify(execFile)(
            "powershell.exe",
            [
              "-NoProfile",
              "-NonInteractive",
              "-Command",
              `$p = Get-Process -Id ${child.pid}\n$p.MainWindowTitle\nif (!$p.CloseMainWindow()) { exit 1 }`,
            ],
            { windowsHide: true, timeout: 5000 },
          );
        const { stdout } = await closeWindow();
        if (simulation && stdout.trim().endsWith("Simulation")) {
          await expect
            .poll(() => simulation.isClosed(), { timeout: 5000 })
            .toBe(true);
          await closeWindow();
        }
        await expect.poll(() => child.exitCode, { timeout: 5000 }).toBe(0);
      } else {
        throw new Error(
          `WinForm exited unexpectedly (${child.exitCode ?? child.signalCode})`,
        );
      }
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      delete this.child;
      delete this.page;
      await this.browser?.close();
      delete this.browser;
    }
  }

  async restart() {
    await this.close();
    return this.launch();
  }
}

export const test = base.extend<{ host: WinForm; app: Page }>({
  host: async ({ browserName }, provide) => {
    if (browserName !== "chromium" || process.platform !== "win32")
      throw new Error("WinForm requires Windows and the Chromium CDP driver.");
    const profile = await mkdtemp(path.join(tmpdir(), "mamep-winform-e2e-"));
    const host = new WinForm(profile);
    try {
      await provide(host);
    } finally {
      try {
        await host.close();
        expect(host.errors, "WebView2 console and page errors").toEqual([]);
      } finally {
        await rm(profile, {
          recursive: true,
          force: true,
          maxRetries: 10,
          retryDelay: 200,
        });
      }
    }
  },
  app: async ({ host }, provide, info) => {
    try {
      await provide(await host.launch());
    } finally {
      if (
        info.status !== info.expectedStatus &&
        host.page &&
        !host.page.isClosed()
      ) {
        const screenshot = info.outputPath("webview2.png");
        await host.page.screenshot({ path: screenshot, timeout: 3000 });
        await info.attach("WebView2", {
          path: screenshot,
          contentType: "image/png",
        });
      }
    }
  },
});

export async function dismissConnection(page: Page) {
  const dialog = page.getByRole("dialog", { name: /^(Connection Settings|连接设置)$/ });
  await dialog.locator(".ant-modal-close").click();
  await expect(dialog).toBeHidden();
}
