import { executableFixture } from "@mamep2026/e2e-fixtures/storage-probe";
import { readFile } from "node:fs/promises";
import { test, expect, type Page } from "../helpers/test";
import { closeSettings, openPluginsSection } from "../helpers/manual-plugins";

/**
 * 确认安装。antd 确认框带缩放进入动画，并行负载下 Playwright 可能在动画早期计算点击坐标
 * 而点到遮罩，导致安装未触发；直接触发 DOM 点击避免坐标随动画移动。
 */
async function confirmInstall(page: Page): Promise<void> {
  const dialog = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Install this plugin?" });
  await expect(dialog).toBeVisible();
  const install = dialog.getByRole("button", { name: "Install", exact: true });
  await expect(install).toBeEnabled();
  await install.evaluate((el) => (el as HTMLElement).click());
}

test("device page keeps its frame and read result across sidebar and viewport changes", async ({ page }) => {
  await openDeviceWithResult(page);
  const iframe = page.locator('iframe[title="Neutral device"]');
  const original = await iframe.elementHandle();
  const result = iframe.contentFrame().locator("output");
  const toggle = page.getByRole("button", { name: "Toggle sidebar" });
  const sidebar = page.locator(".mamep-main > .sheet-sidebar");
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Missing browser viewport");

  async function checkResult() {
    expect(await original.evaluate((node) => node.isConnected)).toBe(true);
    await expect(result).toHaveText("Received response");
  }

  await toggle.click();
  await expect(sidebar).toHaveCount(0);
  await checkResult();
  await toggle.click();
  await expect(sidebar).toBeVisible();
  await checkResult();
  await page.setViewportSize({ ...viewport, width: 1024 });
  await expect(sidebar).toBeVisible();
  await page.setViewportSize({ ...viewport, width: 1023 });
  await expect(page.locator(".mamep-header__menu")).toBeVisible();
  await checkResult();
  await page.setViewportSize(viewport);
  await expect(sidebar).toBeVisible();
  await checkResult();

  // Jump directly into the plugin frame before the sidebar can follow the pointer.
  const handle = await page.locator(".sidebar-panel__resize").boundingBox();
  const frame = await iframe.boundingBox();
  if (!handle || !frame) throw new Error("Missing sidebar handle or plugin frame");
  const y = frame.y + frame.height / 2;
  await page.mouse.move(handle.x + handle.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(frame.x + frame.width / 2, y);
  await page.mouse.up();
  await expect(sidebar).toHaveCSS("width", `${Math.floor(viewport.width * 0.4)}px`);
  await checkResult();
});

async function openDeviceWithResult(page: Page) {
  await page.goto(
    "http://localhost:" +
      (process.env.MAMEP_E2E_PORT ?? "5173") +
      "/?mockTransport=1",
  );
  await expect(page.locator(".ant-layout-header")).toContainText("Online");
  const section = await openPluginsSection(page);
  const manifest = {
    id: "neutral-inspector",
    name: "Neutral inspector",
    description: "Device tool contract",
    version: "1.0.0",
    apiVersion: "0.0",
    platform: { web: true, node: false },
    permissions: [
      "ui-contribution",
      "communication",
      "device-write",
      "file-write",
    ],
    contributes: {
      pages: [
        {
          id: "inspect",
          title: { "en-US": "Neutral device" },
          entry: "view.js",
        },
      ],
    },
  };
  const entrySource = `export function start(root,port){
    const pending=new Map();let next=0,stopped=false,runs=0;
    function call(method,payload){return new Promise((resolve,reject)=>{const requestId=++next;pending.set(requestId,{resolve,reject});port.postMessage({version:0,requestId,method,payload})})}
    port.onmessage=({data})=>{
      if(data.type==="ping")port.postMessage({version:0,type:"pong"});
      const job=pending.get(data.requestId);if(job){pending.delete(data.requestId);if(data.error)job.reject(new Error(data.error));else job.resolve(data.value)}
    };
    root.innerHTML='<button>Read selected</button><button>Cancel</button><output></output><button role="tab">HEX</button><button role="tab">Files</button><button role="tab">Decoded data</button><div class="device-tool__code"></div><div class="device-tool__files"></div><button>Export BIN</button>';
    const [read,cancel,hex,files,decoded,save]=root.querySelectorAll("button");
    const result=root.querySelector("output");
    cancel.onclick=()=>{stopped=true};
    read.onclick=async()=>{
      read.disabled=true;stopped=false;runs++;
      const id=await call("open",{unitAddress:1,access:"exclusive"});
      try{
        for(let i=0;i<(runs===1?1:800)&&!stopped;i++){
          const bytes=await call("exchange",{id,request:{pdu:[3,0,1,0,1],response:[{size:4}]}});
          if(bytes[0]!==3)throw new Error("Missing FC03 response");
        }
        result.textContent=stopped?"Cancelled":"Received response";
      }finally{await call("close",{id});read.disabled=false}
    };
    hex.onclick=()=>root.querySelector(".device-tool__code").textContent="00 FF 80";
    files.onclick=()=>{const list=root.querySelector(".device-tool__files");list.innerHTML="<button>sample.txt</button><pre></pre>";list.firstChild.onclick=()=>list.lastChild.textContent="File preview"};
    decoded.onclick=()=>root.querySelector(".device-tool__files").replaceChildren();
    save.onclick=async()=>{const id=await call("saveStart",{suggestedName:"received.bin",encoding:"base64",mimeType:"application/octet-stream"});await call("saveChunk",{id,data:stopped?"AQID":"AP+A"});await call("saveEnd",id)};
    port.postMessage({version:0,type:"ready"});
  }`;
  await section.getByRole("button", { name: "Install Plugin" }).click();
  await page.getByTestId("plugin-manifest-file-input").setInputFiles({
    name: "unrelated-directory-name.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify(executableFixture(manifest, entrySource, "view.js")),
    ),
  });
  await confirmInstall(page);
  await expect(section).toContainText("Neutral inspector");
  await closeSettings(page);
  const open = page.getByRole("menuitem", { name: "Neutral device" });
  await open.click();
  await open.click();
  await expect(page.getByRole("tab", { name: "Neutral device" })).toHaveCount(
    1,
  );
  const view = page.frameLocator('iframe[title="Neutral device"]');
  const readSelected = view.getByRole("button", { name: "Read selected" });
  await readSelected.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    view.getByText("Received response", { exact: true }),
  ).toBeVisible();
  return { view, open };
}

test("device-only installation keeps its exchange across an unrelated install, cancels, exports bytes and uninstalls", async ({
  page,
}) => {
  const { view, open } = await openDeviceWithResult(page);
  await view.getByRole("tab", { name: "HEX", exact: true }).click();
  await expect(view.locator(".device-tool__code")).toHaveText("00 FF 80");
  await view.getByRole("tab", { name: "Files", exact: true }).click();
  await view.getByRole("button", { name: "sample.txt" }).click();
  await expect(view.locator(".device-tool__files pre")).toHaveText(
    "File preview",
  );
  await view.getByRole("tab", { name: "Decoded data" }).click();
  const downloadEvent = page.waitForEvent("download");
  await view.getByRole("button", { name: "Export BIN" }).click();
  const download = await downloadEvent;
  const file = await download.path();
  expect(file && [...(await readFile(file))]).toEqual([0, 255, 128]);
  type DeviceMock = {
    setResponseDelayMs(ms: number): void;
    getTraffic(): { direction: "request" | "response"; timestamp: number }[];
  };
  await page.evaluate(() =>
    (
      window as unknown as { __mamepMock: DeviceMock }
    ).__mamepMock.setResponseDelayMs(10),
  );
  await view.getByRole("button", { name: "Read selected" }).click();
  const otherManager = await openPluginsSection(page);
  await otherManager.getByRole("button", { name: "Install Plugin" }).click();
  await page.getByTestId("plugin-manifest-file-input").setInputFiles({
    name: "independent.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        format: "mamep-plugin",
        schemaVersion: 0,
        manifest: {
          id: "independent",
          name: "Independent fixture",
          version: "1.0.0",
          apiVersion: "0.0",
          description: "Separate installation",
          platform: { web: true, node: false },
          permissions: [],
          contributes: {},
        },
      }),
    ),
  });
  await confirmInstall(page);
  await expect(otherManager).toContainText("Independent fixture");
  await closeSettings(page);
  const installedAt = await page.evaluate(() => performance.now());
  // The mock retains only its most recent 256 events.
  await expect.poll(() => page.evaluate((after) => {
    const events = (window as unknown as { __mamepMock: DeviceMock }).__mamepMock.getTraffic();
    const request = events.findIndex(event => event.timestamp > after && event.direction === "request");
    return request >= 0 && events.slice(request + 1).some(event => event.direction === "response");
  }, installedAt)).toBe(true);
  await view.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    view.getByRole("button", { name: "Read selected" }),
  ).toBeEnabled();
  const afterCancel = page.waitForEvent("download");
  await view.getByRole("button", { name: "Export BIN" }).click();
  const cancelledFile = await (await afterCancel).path();
  expect(cancelledFile && [...(await readFile(cancelledFile))]).toEqual([
    1, 2, 3,
  ]);
  const manager = await openPluginsSection(page);
  await manager
    .locator(".ant-listy-item")
    .filter({ hasText: "Neutral inspector" })
    .getByRole("button", { name: "Uninstall" })
    .click();
  const uninstall = page
    .locator(".ant-modal-container")
    .filter({ hasText: "Uninstall this plugin?" })
    .getByRole("button", { name: "Uninstall", exact: true });
  await expect(uninstall).toBeEnabled();
  // Same scale-in animation as install; DOM click avoids coordinate drift.
  await uninstall.evaluate((el) => (el as HTMLElement).click());
  await closeSettings(page);
  await expect(open).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Neutral device" })).toHaveCount(
    0,
  );
});
