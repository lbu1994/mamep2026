import { expect, type Locator } from "@playwright/test";
import { adb, readDeviceFile } from "./adb";
import { action, fileAction } from "./trace";

const picker = () => /mCurrentFocus=.*com\.(android|google)\.documentsui\//.test(
  adb(["shell", "dumpsys", "window"]),
);

// 只确认本次 Trace 导出，在下载目录中只操作系统显示的、尚不存在的新文件。
function saveInDownloads(extension: "mtrace" | "mview" | "csv" | "json" | "events.csv", base?: string) {
  const xml = adb(["exec-out", "uiautomator", "dump", "/dev/tty"]);
  const nodes = xml.match(/<node\b[^>]*>/g) ?? [];
  const folder = nodes.find((node) => node.includes(":id/breadcrumb_text"));
  if (!folder || !/text="(下载|Downloads?)"/i.test(folder)) {
    throw new Error("Trace 文件测试需要系统保存窗口位于本机下载目录");
  }
  const title = nodes.find((node) => node.includes('class="android.widget.EditText"'));
  const match = title?.match(/text="((Trace_\d+_\d{13})\.(mtrace|mview|csv|json|events\.csv))"/);
  const name = match?.[1];
  if (!name || match?.[3] !== extension || (base && match[2] !== base)) {
    throw new Error("保存窗口未显示预期的 Trace 文件名");
  }
  const button = nodes.find((node) =>
    node.includes('resource-id="android:id/button1"') && /text="(保存|Save)"/i.test(node),
  );
  const bounds = button?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  if (!bounds) throw new Error("找不到系统保存按钮");
  const path = "/sdcard/Download/" + name;
  const absent = adb(["shell", "test", "!", "-e", path, "&&", "echo", "absent"]);
  if (absent !== "absent" || !picker()) throw new Error("保存目标已变化");
  const x = Math.round((Number(bounds[1]) + Number(bounds[3])) / 2);
  const y = Math.round((Number(bounds[2]) + Number(bounds[4])) / 2);
  adb(["shell", "input", "tap", String(x), String(y)]);
  return { path, name, base: match[2] };
}

async function readExport({ path, name }: { path: string; name: string }, marker: string) {
  await expect.poll(() => adb(["shell", "test", "-s", path, "&&", "echo", "ready", "||", "echo", "pending"]))
    .toBe("ready");
  const buffer = readDeviceFile(path);
  expect(buffer.toString("utf8")).toContain(marker);
  adb(["shell", "rm", path]);
  return { name, buffer };
}

export async function exportTrace(studio: Locator, extension: "mtrace" | "mview") {
  await fileAction(studio, extension === "mtrace" ? "Save trace as" : "Save analysis view");
  const dialog = studio.page().locator(".ts-modal .ant-modal:visible");
  await action(dialog, "Save").click();
  await expect.poll(picker, { timeout: 12_000 }).toBe(true);
  const { path, name } = saveInDownloads(extension);
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  return readExport({ path, name }, extension === "mtrace" ? '"kind":"MTRACE"' : '"kind":"MVIEW"');
}

export async function exportCsv(studio: Locator) {
  await fileAction(studio, "Export CSV");
  const dialog = studio.page().locator(".ts-modal .ant-modal:visible");
  await action(dialog, "Export CSV").click();
  const files = [];
  let base: string | undefined;
  for (const [extension, marker] of [
    ["csv", "No,Timestamp,Elapsed_ms,"],
    ["json", '"timestampSource"'],
    ["events.csv", "Event,Timestamp,No,Channel,EventType,Reason"],
  ] as const) {
    await expect.poll(picker, { timeout: 12_000 }).toBe(true);
    const target = saveInDownloads(extension, base);
    base = target.base;
    files.push(await readExport(target, marker));
  }
  await expect(dialog).toBeHidden();
  return files;
}
