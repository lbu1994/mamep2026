import { it, expect, afterEach } from "vitest";
import { mkdtemp, rm, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TraceDisk } from "./trace-disk";

const options = {
  op: "open",
  version: 1,
  key: "job",
  taskBytes: 8,
  globalBytes: 10,
  freeBytes: 1,
  cycle: true,
  reuse: false,
  format: "mtrace",
  label: "test",
} as const;
const append = (seq: number, segment: number, text = "1234") => ({
  op: "append" as const,
  version: 1 as const,
  key: "job",
  seq,
  segment,
  parts: [{ suffix: "mtrace" as const, text }],
});
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const clean of cleanup.splice(0)) await clean();
});
async function setup() {
  const path = await mkdtemp(join(tmpdir(), "trace-integration-"));
  const disk = new TraceDisk(async () => path);
  cleanup.push(async () => {
    await disk.dispose();
    await rm(path, { recursive: true, force: true });
  });
  const folder = async () => join(path, (await readdir(path))[0] ?? "");
  return { disk, path, folder };
}
it("serializes writes and only deletes a closed generation owned by this task", async () => {
  const { disk, folder } = await setup();
  expect((await disk.run(options)).state).toBe("written");
  const dir = await folder();
  await writeFile(join(dir, "manual.txt"), "untouched");
  const writes = await Promise.all([disk.run(append(1, 1)), disk.run(append(2, 1, "5678"))]);
  expect(writes.map((r) => r.state)).toEqual(["written", "written"]);
  expect(await readFile(join(dir, "Trace_000001.mtrace"), "utf8")).toBe("12345678");
  expect((await disk.run(append(2, 1))).state).toBe("failed");
  expect(await disk.run(append(3, 2))).toMatchObject({ state: "written", bytes: 4, firstSegment: 2 });
  expect((await readdir(dir)).sort()).toEqual(["Trace_000002.mtrace", "manual.txt"].sort());
  await disk.dispose();
  expect((await disk.run(append(4, 2))).state).toBe("failed");
});
it("reserves disk space, protects changed files and rejects late requests", async () => {
  const { disk, path, folder } = await setup();
  expect((await disk.run({ ...options, freeBytes: Number.MAX_SAFE_INTEGER })).state).toBe("space");
  expect(await readdir(path)).toEqual([]);
  await disk.run(options);
  await disk.run(append(1, 1));
  await disk.run(append(2, 2));
  const file = join(await folder(), "Trace_000001.mtrace");
  await writeFile(file, "owned by user");
  expect((await disk.run(append(3, 3))).state).toBe("quota");
  expect(await readFile(file, "utf8")).toBe("owned by user");
});
it("accounts for all active jobs and writes CSV groups with a single metadata member", async () => {
  const { disk, folder } = await setup();
  await disk.run({ ...options, format: "csv", cycle: false });
  const dir = await folder();
  expect(
    (
      await disk.run({
        ...append(1, 1),
        parts: [
          { suffix: "csv", text: "A" },
          { suffix: "json", text: "{}" },
          { suffix: "events.csv", text: "E" },
        ],
      })
    ).state,
  ).toBe("written");
  expect(
    (
      await disk.run({
        ...append(2, 1),
        parts: [
          { suffix: "csv", text: "B" },
          { suffix: "events.csv", text: "F" },
        ],
      })
    ).state,
  ).toBe("written");
  await disk.run({ ...options, key: "other" });
  expect((await disk.run({ ...append(1, 1, "12345"), key: "other" })).state).toBe("quota");
  await disk.run({ op: "close", version: 1, key: "job" });
  expect((await disk.run({ ...append(1, 1, "12345"), key: "other" })).state).toBe("written");
  expect(await readFile(join(dir, "Trace_000001.csv"), "utf8")).toBe("AB");
  expect(await readFile(join(dir, "Trace_000001.events.csv"), "utf8")).toBe("EF");
});
it("closes a pending selection without creating a job", async () => {
  const disk = new TraceDisk(async () => undefined);
  expect((await disk.run(options)).state).toBe("cancelled");
  const pending = disk.run(options);
  await disk.dispose();
  expect((await pending).state).toBe("cancelled");
});

it("seals event files independently and rejects paths or late appends", async () => {
  const { disk, folder } = await setup();
  await disk.run({ ...options, taskBytes: 4096, globalBytes: 4096 });
  const a = "Motor_20261227_103015_123_T0001";
  const b = "Motor_20261227_103015_456_T0002";
  expect((await disk.run({ ...append(1, 1), eventFile: "../" + a })).state).toBe("failed");
  expect((await disk.run({ ...append(1, 1, "part1"), eventFile: a })).state).toBe("written");
  expect((await disk.run({ ...append(2, 1, "part2"), eventFile: a, eventEnd: true })).state).toBe("written");
  expect((await disk.run({ ...append(3, 1, "stale"), eventFile: a })).state).toBe("failed");
  expect((await disk.run({ ...append(3, 2, "second"), eventFile: b, eventEnd: true })).state).toBe("written");
  const dir = await folder();
  expect(await readFile(join(dir, a + ".mtrace"), "utf8")).toBe("part1part2");
  expect(await readFile(join(dir, b + ".mtrace"), "utf8")).toBe("second");
});

it("checks local trust without opening a chooser or granting lasting permissions", async () => {
  let allowed = true,
    opened = false;
  const disk = new TraceDisk(
    async () => {
      opened = true;
      return undefined;
    },
    () => allowed,
  );
  const check = { op: "check", version: 1, key: "capability" } as const;
  expect((await disk.run(check)).state).toBe("written");
  allowed = false;
  expect((await disk.run(check)).state).toBe("unavailable");
  expect((await disk.run(options)).state).toBe("unavailable");
  expect(opened).toBe(false);
  await disk.dispose();
});
