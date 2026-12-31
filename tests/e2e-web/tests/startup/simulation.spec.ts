import { openCommandMenu } from "@mamep2026/e2e-fixtures/register-menus";
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import {
  installExecutablePlugin,
  openPluginsSection,
} from "../helpers/manual-plugins";

const url =
  "http://localhost:" +
  (process.env.MAMEP_E2E_PORT ?? 5173) +
  "/?mockTransport=1";
async function open(page: Page) {
  await page.locator(".app-settings-button").click();
  await page.getByRole("tab", { name: "Workspace" }).click();
  const button = page.getByRole("button", { name: "Open simulation" });
  const exportButton = page.getByRole("button", {
    name: "Export Workspace",
    exact: true,
  });
  await expect(button).toBeVisible();
  await expect(exportButton).toBeVisible();
  const bounds = (element: typeof button) =>
    element.evaluate((el) => {
      const { x, width } = el.getBoundingClientRect();
      return [x, width];
    });
  await button.click({ trial: true });
  await expect(async () => {
    expect(await bounds(button)).toEqual(await bounds(exportButton));
  }).toPass({ timeout: 5000 });
  const [sim] = await Promise.all([page.waitForEvent("popup"), button.click()]);
  await expect(sim.locator(".simulation-status")).toContainText("Simulating");
  await expect(sim.locator(".connection-target")).toHaveCount(0);
  const status = sim.locator(".simulation-status");
  const color = await status.evaluate((el) => getComputedStyle(el).color);
  await expect(status.locator(".mamep-header__device")).toHaveCSS(
    "color",
    color,
  );
  await expect(status.getByRole("status")).toHaveCSS("color", color);
  return sim;
}
test("a separate simulation keeps its values and leaves the parent session online", async ({
  page,
  context,
}) => {
  await context.addInitScript(() => {
    if (location.search === "?simulation=1")
      Object.defineProperty(navigator, "serial", {
        get() {
          throw Error("Unexpected Web Serial access");
        },
      });
  });
  await page.goto(url);
  await expect(page.locator(".connection-cluster__button")).toContainText(
    "Online",
  );
  const sim = await open(page);
  expect(await sim.evaluate(() => "__mamepMock" in window)).toBe(false);
  const read = sim.locator('[aria-label^="Read row 6,"]');
  await read.click();
  await sim.getByText("1500", { exact: true }).first().dblclick();
  const editor = sim.locator('input[data-register-cell="data"]');
  await editor.fill("2847");
  await editor.press("Enter");
  await sim.locator('[aria-label^="Write row 6,"]').click();
  await expect(sim.getByText(/Write succeeded/).first()).toBeVisible();
  await sim.reload();
  await expect(sim.locator(".simulation-status")).toContainText("Simulating");
  await read.click();
  await expect(sim.getByText("2847", { exact: true }).first()).toBeVisible();
  await sim.getByRole("button", { name: /Signals .*Closed/ }).click();
  await sim.getByText("Start", { exact: true }).click();
  await expect(sim.getByText(/Latest #[1-9]/).first()).toBeVisible();
  await page.bringToFront();
  await page.getByText("Open simulation", { exact: true }).click();
  expect(context.pages()).toHaveLength(2);
  await expect(
    page.getByText("Copy workspace to simulation", { exact: true }),
  ).toHaveCount(0);
  const tracks = sim.locator(".ts-track");
  await expect(tracks).toHaveCount(5);
  for (const [index, name] of [
    "Frequency",
    "Voltage",
    "Current",
    "Speed",
    "Power",
  ].entries()) {
    await expect(tracks.nth(index).locator(".ts-tag")).toHaveCount(1);
    await expect(tracks.nth(index).locator(".ts-tag")).toHaveAttribute(
      "title",
      name,
    );
  }
  await expect(page.locator(".connection-cluster__button")).toContainText(
    "Online",
  );
  await expect(page.getByText("2847", { exact: true })).toHaveCount(0);
});
async function startDevice(page: Page) {
  await page.goto(new URL("?simulation=1", url).href);
  await expect(page.locator(".simulation-status")).toContainText("Simulating");
  await page.getByRole("tab", { name: "Simulated traffic" }).click();
}
const readFirst = (page: Page) =>
  page.getByRole("button", { name: /^Read row 1,/ }).click();
const firstData = (page: Page) =>
  page.locator('[data-register-cell="data"]:visible').first();
const frames = (page: Page) => page.locator(".comm-log .log-row");
async function clearFrames(page: Page) {
  await page
    .locator(".bottom-panel:visible")
    .getByRole("button", { name: /Clear$/ })
    .click();
  await expect(frames(page)).toHaveCount(0);
}

test("holding and input registers show the same five periodic signals at the same simulation time", async ({
  page,
}) => {
  await startDevice(page);
  await page.locator(".simulation-status").click();
  await page.getByRole("checkbox", { name: "Pause signals" }).check();
  await page.getByRole("button", { name: "Apply" }).click();
  const names = ["Frequency", "Voltage", "Current", "Speed", "Power"];
  async function sample(count: number) {
    const labels = page.locator('[data-register-cell="name"]:visible');
    for (const [index, name] of names.entries())
      await expect(labels.nth(index)).toHaveText(name);
    const comm = await openCommandMenu(page, "Comm");
    await comm.getByRole("menuitem", { name: /Read All/ }).click();
    await expect(
      page.getByText(count + " Succeeded", { exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    const values = await page
      .locator('[data-register-cell="data"]:visible')
      .allTextContents();
    expect(values).toHaveLength(count);
    return values.slice(0, 5);
  }
  const holding = await sample(10);
  await page.getByRole("tab", { name: /INPUT REGISTERS/ }).click();
  expect(await sample(5)).toEqual(holding);
});

test("Read All decodes ten example rows, polling reads only and all four RTU tables respond", async ({
  page,
}) => {
  await startDevice(page);
  const comm = await openCommandMenu(page, "Comm");
  await comm.getByRole("menuitem", { name: /Read All/ }).click();
  await expect(page.getByText("10 Succeeded", { exact: true })).toBeVisible();
  await expect(page.locator('[data-register-cell="data"]:visible')).toHaveText([
    /^(?:[2-7]\d|80)$/,
    /^(?:21[5-9]|22[0-5])$/,
    /^(?:\d{1,2}|100)$/,
    /^\d{1,4}$/,
    /^\d+$/,
    "1500",
    "100",
    "0001",
    "-10",
    "125",
  ]);
  await page.keyboard.press("Escape");
  await clearFrames(page);
  const poll = page.getByRole("switch", { name: /^Poll row 1,/ });
  await poll.click();
  await expect(frames(page).nth(2)).toContainText("01 03 00 00 00 01");
  await poll.click();
  await expect(poll).not.toBeChecked();
  await expect(frames(page).filter({ hasText: "01 10" })).toHaveCount(0);
  for (const [name, fc] of [
    ["DISCRETE INPUTS", "02"],
    ["INPUT REGISTERS", "04"],
    ["COILS", "01"],
  ] as const) {
    await page.getByRole("tab", { name: new RegExp(name) }).click();
    await clearFrames(page);
    await readFirst(page);
    await expect(frames(page).nth(0)).toContainText(
      "01 " + fc + " 00 00 00 01",
    );
    await expect(frames(page).nth(1)).toContainText("01 " + fc);
    if (fc === "04") {
      await expect(firstData(page)).toHaveText(/^(?:[2-7]\d|80)$/);
    } else await expect(firstData(page)).toHaveText(/^[01]$/);
    if (fc !== "01")
      await expect(
        page.getByRole("button", { name: /^Write row 1,/ }),
      ).toHaveCount(0);
  }
  await firstData(page).click();
  const editor = page.locator('input[data-register-cell="data"]');
  await editor.fill("1");
  await editor.press("Enter");
  await clearFrames(page);
  await page.getByRole("button", { name: /^Write row 1,/ }).click();
  await expect(frames(page).nth(0)).toContainText("01 0F 00 00 00 01 01 01");
  await expect(frames(page).nth(1)).toContainText("01 0F 00 00 00 01");
  await clearFrames(page);
  await readFirst(page);
  await expect(frames(page).nth(1)).toContainText("01 01 01 01");
  await expect(firstData(page)).toHaveText("1");
});

const readSetpoint = (page: Page) =>
  page.getByRole("button", { name: /^Read row 6,/ }).click();
const setpointData = (page: Page) =>
  page.locator('[data-register-cell="data"]:visible').nth(5);

test("Signals plots five waves with previously saved input rules and fixed holding values", async ({
  page,
}) => {
  await page.goto(url);
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mamep2026-simulation", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("kv");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const signals = [
        ["sine", 20, 80],
        ["random", 215, 225],
        ["triangle", 0, 100],
        ["saw", 0, 3000],
        ["counter", 0, 65535],
        ["toggle", 0, 1],
        ["toggle", 0, 1],
      ] as const;
      const rules = signals.map(([source, min, max], index) => {
        const address = index < 5 ? index : index - 5;
        return {
          slave: 1,
          table: index < 5 ? "input-register" : "discrete-input",
          start: address,
          end: address,
          source,
          min,
          max,
          period: 1000,
          offset: 0,
          fault: "normal",
        };
      });
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(
        {
          schemaVersion: 0,
          elapsed: 0,
          cells: [1500, 100, 1, 65526, 16712, 2847].map((value, address) => [
            1,
            "holding-register",
            address,
            value,
          ]),
          settings: {
            speed: 1,
            paused: false,
            timeout: 0,
            exception: 0,
            delay: 20,
            rules,
          },
        },
        "device",
      );
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  });
  const sim = await open(page);
  await readSetpoint(sim);
  await expect(setpointData(sim)).toHaveText("2847");
  await sim.getByRole("button", { name: /Signals .*Closed/ }).click();
  await sim.getByText("Start", { exact: true }).click();
  await expect(sim.getByText(/Latest #[1-9]/).first()).toBeVisible();
  const channels = sim.locator(".ts-channel .ts-value span");
  await expect(channels).toHaveCount(5);
  const observed = Array.from({ length: 5 }, () => new Set<number>());
  await expect
    .poll(
      async () => {
        (await channels.allTextContents()).forEach((value, index) => {
          if (/^\d+$/.test(value)) observed[index]?.add(Number(value));
        });
        return observed.map((values) => values.size > 1);
      },
      { intervals: [80, 110, 150], timeout: 10000 },
    )
    .toEqual([true, true, true, true, true]);
});

test("injected exceptions and timeouts preserve Data and a reset restores reads", async ({
  page,
}) => {
  await startDevice(page);
  await readSetpoint(page);
  await expect(setpointData(page)).toHaveText("1500");
  const settings = page.locator(".simulation-status");
  await settings.click();
  await page.getByLabel("Exception (%)").fill("100");
  await page.getByRole("button", { name: "Apply" }).click();
  await clearFrames(page);
  await readSetpoint(page);
  await expect(frames(page).nth(1)).toContainText("01 83 02");
  await expect(setpointData(page)).toHaveText("1500");
  await settings.click();
  await page.getByLabel("Timeout (%)").fill("100");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("alert")).toContainText("probability total");
  await page.getByLabel("Exception (%)").fill("0");
  await page.getByRole("button", { name: "Apply" }).click();
  await clearFrames(page);
  await readSetpoint(page);
  await expect(
    page.getByRole("img", { name: /No response from the device/ }),
  ).toBeVisible();
  await expect(setpointData(page)).toHaveText("1500");
  await settings.click();
  await page.getByRole("button", { name: "Reset device" }).click();
  await page
    .locator(".ant-popconfirm")
    .getByRole("button", { name: "Reset device" })
    .click();
  await clearFrames(page);
  await readSetpoint(page);
  await expect(frames(page).nth(1)).toContainText("01 03 02 05 DC BA 8D");
  await expect(page.locator(".simulation-status")).toContainText("Simulating");
});

test("a write delayed beyond the timeout keeps the edit and leaves the device unchanged", async ({
  page,
}) => {
  await startDevice(page);
  await readSetpoint(page);
  await expect(setpointData(page)).toHaveText("1500");
  const setDelay = async (ms: number) => {
    await page.locator(".simulation-status").click();
    await page.getByLabel("Delay (ms)").fill(String(ms));
    await page.getByRole("button", { name: "Apply" }).click();
  };
  await setDelay(500);
  await setpointData(page).dblclick();
  const editor = page.locator('input[data-register-cell="data"]');
  await editor.fill("2222");
  await editor.press("Enter");
  await clearFrames(page);
  await page.getByRole("button", { name: /^Write row 6,/ }).click();
  await expect(frames(page).first()).toContainText(
    "01 10 00 05 00 01 02 08 AE",
  );
  await expect(
    page.getByRole("img", { name: /No response from the device/ }),
  ).toBeVisible();
  await expect(setpointData(page)).toHaveText("2222");
  await setDelay(20);
  await clearFrames(page);
  await readSetpoint(page);
  await expect(frames(page).nth(1)).toContainText("01 03 02 05 DC BA 8D");
  await expect(setpointData(page)).toHaveText("1500");
});

test("the five read-only holding rules and two discrete toggles are editable in settings", async ({
  page,
}) => {
  await startDevice(page);
  const write = (row: number) =>
    page.getByRole("button", { name: new RegExp("^Write row " + row + ",") });
  for (let row = 1; row <= 5; row++) await expect(write(row)).toBeDisabled();
  for (let row = 6; row <= 10; row++) await expect(write(row)).toBeEnabled();
  await page.keyboard.press("Control+Enter");
  const rules = page.locator(".simulation-options details");
  await expect(rules).toHaveCount(7);
  const sources = ["Sine", "Random", "Triangle", "Sawtooth", "Counter"];
  for (const index of [0, 1])
    await expect(rules.nth(5 + index).locator("summary")).toHaveText(
      "1 · Discrete inputs · " + index + "–" + index + " · Toggle · Normal",
    );
  for (const [index, source] of sources.entries()) {
    const rule = rules.nth(index);
    await expect(rule.locator("summary")).toHaveText(
      "1 · Holding registers · " +
        index +
        "–" +
        index +
        " · " +
        source +
        " · Normal · Read-only signal",
    );
    await rule.locator("summary").click();
    await expect(rule.getByLabel("Period (ms)")).toHaveValue("1000");
    await expect(rule.getByLabel("Period (ms)")).toBeDisabled();
  }
  await rules.first().getByRole("button", { name: "Remove" }).click();
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(write(1)).toBeEnabled();
  await expect(write(2)).toBeDisabled();
  await page.locator(".simulation-status").click();
  await page.getByRole("button", { name: "Reset device" }).click();
  await page
    .locator(".ant-popconfirm")
    .getByRole("button", { name: "Reset device" })
    .click();
  await expect(write(1)).toBeDisabled();
});

test("an isolated plugin supplies simulation values and loses access when disabled", async ({
  page,
}) => {
  await page.goto(url);
  await expect(page.locator(".connection-cluster__button")).toContainText(
    "Online",
  );
  await installExecutablePlugin(page, {
    pluginId: "example-simulation",
    pluginName: "Simulation signals",
  });
  const sim = await open(page);
  await sim.locator(".simulation-status").click();
  await sim.getByText("Add rule", { exact: true }).click();
  const rule = sim.locator(".simulation-options details").last();
  await rule.locator("summary").click();
  await expect(rule.getByLabel("First address")).toHaveValue("5");
  await rule.getByLabel("First address").fill("6");
  await rule
    .locator("select")
    .nth(1)
    .selectOption("example-simulation:sensors");
  await sim.getByRole("checkbox", { name: /Clear manual/ }).check();
  await sim.getByRole("button", { name: "Apply" }).click();
  await sim.locator('[aria-label^="Read row 7,"]').click();
  await expect(
    sim.locator('[data-register-cell="data"]:visible').nth(6),
  ).toHaveText(/^[2-7][0-9]$|^80$/);
  await sim.locator(".simulation-status").click();
  const plugins = await openPluginsSection(page);
  await plugins.getByRole("switch").first().click();
  await expect(sim.locator(".simulation-options")).toContainText(
    "Generator unavailable",
  );
});
