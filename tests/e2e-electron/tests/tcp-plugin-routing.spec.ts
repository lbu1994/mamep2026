import { groupTablesByType, openCommandMenu } from "@mamep2026/e2e-fixtures/register-menus";
import { connectDesktopTcp } from "@mamep2026/e2e-fixtures/desktop-app";
import { readFile, writeFile } from "node:fs/promises";
import { executableFixture } from "@mamep2026/e2e-fixtures/storage-probe";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { createServer, type Socket } from "node:net";
import { createRequire } from "node:module";
import path from "node:path";
import {
  launchIsolatedElectron,
  closeIsolatedElectron,
} from "../launch-isolated-electron";

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, "../../..");

async function plugins(page: Page) {
  await page
    .getByRole("button", { name: /^(Settings|设置)$/ })
    .evaluate((element) => (element as HTMLElement).click());
  await page.waitForSelector(".settings-modal:visible", { timeout: 5000 });
  const tab = page
    .locator(".settings-modal")
    .getByRole("tab", { name: /^(Plugins|插件)$/ });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  const manager = page.getByTestId("plugin-manager");
  await expect(manager).toBeVisible();
  return manager;
}

test("Electron TCP consumes a hot-installed codec and table transform through the production bridge", async () => {
  const received: number[][] = [];
  const values = new Map<number, number>([
    [15, 42],
    [17, 43],
  ]);
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    let pending = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 7) {
        const length = pending.readUInt16BE(4) + 6;
        if (pending.length < length) return;
        const request = pending.subarray(0, length);
        pending = pending.subarray(length);
        received.push([...request]);
        const address = request.readUInt16BE(8);
        const count = request.readUInt16BE(10);
        let pdu: number[];
        if (request[7] === 65) {
          pdu = [65, count * 2];
          for (let index = 0; index < count; index++) {
            const value = values.get(address + index) ?? 0;
            pdu.push(value >> 8, value & 255);
          }
        } else if (request[7] === 66) {
          for (let index = 0; index < count; index++)
            values.set(address + index, request.readUInt16BE(12 + index * 2));
          pdu = [66];
        } else throw new Error(`Unexpected function code ${request[7]}`);
        socket.write(
          Buffer.from([
            request[0] ?? 0,
            request[1] ?? 0,
            0,
            0,
            0,
            pdu.length + 1,
            request[6] ?? 0,
            ...pdu,
          ]),
        );
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const endpoint = server.address();
  if (endpoint === null || typeof endpoint === "string")
    throw new Error("Missing loopback port");
  const { app, userDataDir } = await launchIsolatedElectron({
    executablePath: require("electron") as string,
    mainEntry: "dist-electron/main.js",
    cwd: root,
  });
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await expect(page.getByRole("dialog", { name: /^(Connection Settings|连接设置)$/ })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => performance.getEntriesByName("mamep:startup:plugins-settled").length),
      )
      .toBeGreaterThan(0);
    await page.locator(".ant-modal-container:visible .ant-modal-close").click();
    await expect(page.getByRole("dialog", { name: /^(Connection Settings|连接设置)$/ })).toBeHidden();
    const fixturePath = path.join(
      root,
      "tests/e2e-electron/fixtures/tcp-plugin.mjs",
    );
    const entrySource = await readFile(fixturePath, "utf8");
    const { manifest } = await import(pathToFileURL(fixturePath).href);
    const packagePath = path.join(userDataDir, "tcp-routing-fixture.json");
    await writeFile(
      packagePath,
      JSON.stringify(executableFixture(manifest, entrySource)),
    );
    await app.evaluate(({ dialog }, fixture) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [fixture],
      });
    }, packagePath);
    const section = await plugins(page);
    const confirm = page
      .locator(".ant-modal:visible")
      .filter({ hasText: /Install this plugin\?|安装此插件？/ });
    const installButton = section.getByRole("button", { name: /Install Plugin|安装插件/ });
    await expect(async () => {
      await installButton.evaluate((element) => (element as HTMLElement).click());
      await expect(confirm).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15000 });
    await confirm.locator(".ant-btn-primary").click();
    await expect(confirm).toBeHidden();
    await expect(
      section.getByTestId("host-plugin-state-tcp-routing-fixture"),
    ).toContainText(/Host: active|宿主：已激活/);
    await page.locator(".settings-modal .ant-modal-close").click();
    await connectDesktopTcp(page, endpoint.port);
    await groupTablesByType(page);
    await page
      .getByRole("button", { name: "TCP fixture", exact: true })
      .click();
    await page.evaluate(() => {
      const logs: unknown[] = [];
      Reflect.set(window, "tcpPluginLogs", logs);
      const bridge = Reflect.get(window, "mamepHost") as {
        onEvent(
          listener: (event: { kind: string; payload: unknown }) => void,
        ): () => void;
      };
      bridge.onEvent((event) => {
        if (event.kind === "comm-log") logs.push(event.payload);
      });
    });
    const tableMenu = await openCommandMenu(page, "Table");
    await tableMenu.getByRole("menuitem", { name: /Address Adjust|地址调整/ }).click();
    await page.getByRole("combobox", { name: /Address Adjust|地址调整/ }).click();
    await page.getByText("tcp-routing-fixture:offset", { exact: true }).last().click();
    await expect(page.getByLabel("offset", { exact: true })).toHaveValue("5");
    await page.getByRole("dialog", { name: /^(Address Adjust|地址调整)$/ }).getByRole("button", { name: /^(Close|关闭)$/ }).click();
    const addressName = /^(Address.*row 1,|地址\[十进制\].*第 1 行，)/;
    await page.getByRole("button", { name: addressName }).click();
    const address = page.getByRole("textbox", { name: addressName });
    await address.fill("10");
    await address.press("Enter");
    await page
      .getByRole("button", { name: /^(Read row |读取第 )/ })
      .first()
      .click();
    const data = page.locator('[data-register-cell="data"]:visible').first();
    await expect(data).toHaveText("002A");
    expect(received[0]?.slice(2, 12)).toEqual([0, 0, 0, 6, 1, 65, 0, 15, 0, 1]);
    await data.click();
    const dataInput = page.getByRole("textbox", { name: /^(Data, row 1,|数据，第 1 行，)/ });
    await dataInput.fill("1234");
    await dataInput.press("Enter");
    await page
      .getByRole("button", { name: /^(Write row |写入第 )/ })
      .first()
      .click();
    await expect.poll(() => values.get(15)).toBe(0x1234);
    await (await openCommandMenu(page, "Table")).getByRole("menuitem", { name: /Address Adjust|地址调整/ }).click();
    await page.getByLabel("offset", { exact: true }).fill("7");
    await page.getByRole("dialog", { name: /^(Address Adjust|地址调整)$/ }).getByRole("button", { name: /^(Close|关闭)$/ }).click();
    await page
      .getByRole("button", { name: /^(Read row |读取第 )/ })
      .first()
      .click();
    await expect(data).toHaveText("002B");
    const logs: unknown = await page.evaluate(() =>
      Reflect.get(window, "tcpPluginLogs"),
    );
    expect(logs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: expect.objectContaining({
            pluginId: "tcp-routing-fixture",
            userAddress: 10,
            sentAddress: 15,
          }),
        }),
        expect.objectContaining({
          event: expect.objectContaining({
            pluginId: "tcp-routing-fixture",
            userAddress: 10,
            sentAddress: 17,
          }),
        }),
      ]),
    );

    const manager = await plugins(page);
    const row = manager
      .locator(".ant-listy-item")
      .filter({ hasText: "TCP routing fixture" });
    await row.getByRole("switch").click();
    await expect(
      manager.getByTestId("host-plugin-state-tcp-routing-fixture"),
    ).toContainText(/Host: disabled|宿主：已禁用/);
    const sentBefore = received.length;
    const rejected = await page.evaluate(async () => {
      const bridge = Reflect.get(window, "mamepHost") as {
        sessionBatchRead(
          id: string,
          rows: { key: string; sheetId: string; address: number }[],
          route: { unitAddress: number; protocol: string },
        ): Promise<unknown>;
      };
      return bridge.sessionBatchRead(
        "revoked",
        [{ key: "row", sheetId: "sheet", address: 10 }],
        { unitAddress: 1, protocol: "tcp-routing-fixture:fixture-tcp" },
      );
    });
    expect(rejected).toMatchObject({ ok: false, error: { code: "REQUEST_ROUTE_PROTOCOL_MISMATCH" } });
    expect(received).toHaveLength(sentBefore);
    await test.info().attach("tcp-plugin-evidence.json", {
      body: JSON.stringify({ received, logs, rejected }, null, 2),
      contentType: "application/json",
    });
    expect(errors).toEqual([]);
  } finally {
    await closeIsolatedElectron(app, userDataDir);
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
