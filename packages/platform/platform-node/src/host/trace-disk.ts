import { mkdir, open, statfs, lstat, unlink, realpath, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { traceCommand, type TraceCommand, type TraceReply } from "@mamep2026/platform-api";

type Options = Extract<TraceCommand, { op: "open" }>;
type Member = { path: string; handle: FileHandle; ino: bigint; size: number; modified: bigint };
type Group = { eventFile?: string; sealed?: boolean; number: number; members: Map<string, Member> };
type Task = {
  device: bigint;
  root: string;
  options: Options;
  bytes: number;
  seq: number;
  group: Group;
  closed: Group[];
};
const reply = (state: TraceReply["state"], task?: Task): TraceReply => ({
  version: 1,
  state,
  bytes: task?.bytes ?? 0,
  firstSegment: task?.closed[0]?.number ?? task?.group.number ?? 1,
});

async function seal(group: Group) {
  if (group.sealed) return;
  const results = await Promise.allSettled([...group.members.values()].map((m) => m.handle.close()));
  if (results.some((r) => r.status === "rejected")) throw Error("Close failed");
  group.sealed = true;
}
async function prune(task: Task) {
  const group = task.closed[0];
  if (!group) return false;
  const members = [...group.members.values()];
  for (const file of members) {
    const info = await lstat(file.path, { bigint: true });
    if (
      !info.isFile() ||
      info.nlink !== 1n ||
      info.ino !== file.ino ||
      info.size !== BigInt(file.size) ||
      info.mtimeNs !== file.modified
    )
      return false;
  }
  for (const file of members) {
    await unlink(file.path);
    task.bytes -= file.size;
  }
  task.closed.shift();
  return true;
}
async function write(task: Task, suffix: string, text: string) {
  let m = task.group.members.get(suffix);
  if (!m) {
    const path = join(
      task.root,
      (task.group.eventFile ?? "Trace_" + String(task.group.number).padStart(6, "0")) + "." + suffix,
    );
    const handle = await open(path, "wx");
    m = { path, handle, ino: 0n, size: 0, modified: 0n };
    task.group.members.set(suffix, m);
  }
  await m.handle.writeFile(text, "utf8");
  await m.handle.sync();
  const info = await m.handle.stat({ bigint: true });
  const length = Buffer.byteLength(text);
  if (info.size !== BigInt(m.size + length)) throw Error("Size changed");
  m.ino = info.ino;
  m.size += length;
  m.modified = info.mtimeNs;
  task.bytes += length;
}

/** Only host-generated child names are writable. Serialize disk reservations and commits. */
export class TraceDisk {
  private tasks = new Map<string, Task>();
  private tail = Promise.resolve();
  private pending = 0;
  private directory: string | undefined;
  private epoch = 0;
  private choose: () => Promise<string | undefined>;
  private allowed: () => boolean;
  constructor(choose: () => Promise<string | undefined>, allowed = () => true) {
    this.choose = choose;
    this.allowed = allowed;
  }
  run = async (input: TraceCommand): Promise<TraceReply> => {
    const parsed = traceCommand.safeParse(input);
    if (!parsed.success || this.pending >= 24) return reply("failed");
    const command = parsed.data;
    const epoch = this.epoch;
    this.pending++;
    const next = this.tail
      .then(async () => {
        if (epoch !== this.epoch) return reply("cancelled");
        try {
          if (command.op === "close") return await this.finish(command.key);
          if (!this.allowed()) return reply("unavailable");
          if (command.op === "check") return reply("written");
          if (command.op === "open") return await this.begin(command, epoch);
          const task = this.tasks.get(command.key);
          if (!task || command.seq !== task.seq + 1) return reply("failed");
          return await this.append(task, command);
        } catch {
          return reply("failed", this.tasks.get(command.key));
        }
      })
      .finally(() => {
        this.pending--;
      });
    this.tail = next.then(() => undefined);
    return next;
  };
  private async begin(options: Options, epoch: number) {
    if (this.tasks.size >= 8 || this.tasks.has(options.key) || options.taskBytes > options.globalBytes)
      return reply("failed");
    const chosen = options.reuse && this.directory ? this.directory : await this.choose();
    if (!chosen || this.epoch !== epoch || !this.allowed()) return reply("cancelled");
    const parent = await realpath(chosen);
    const info = await statfs(parent);
    const device = (await lstat(parent, { bigint: true })).dev;
    if (info.bavail * info.bsize <= options.freeBytes) return reply("space");
    const label = options.label.replace(/[^\p{L}\p{N}_-]/gu, "_").slice(0, 80);
    const root = join(parent, "Trace_" + label + "_" + Date.now() + "_" + randomUUID().slice(0, 8));
    await mkdir(root);
    if (epoch !== this.epoch) return reply("cancelled");
    this.directory = parent;
    this.tasks.set(options.key, {
      root,
      device,
      options,
      bytes: 0,
      seq: 0,
      group: { number: 1, members: new Map() },
      closed: [],
    });
    return reply("written");
  }
  private async append(task: Task, cmd: Extract<TraceCommand, { op: "append" }>) {
    const { options, root } = task;
    const { parts, segment } = cmd;
    if (segment < task.group.number || segment > task.group.number + 1 || (await realpath(root)) !== root)
      return reply("failed", task);
    const first = segment !== task.group.number || !task.group.members.size;
    if (
      (cmd.eventFile && options.format !== "mtrace") ||
      (cmd.eventEnd && !cmd.eventFile) ||
      (!first && (task.group.sealed || cmd.eventFile !== task.group.eventFile))
    )
      return reply("failed", task);
    const expected =
      options.format === "mtrace" ? "mtrace" : first ? "csv,events.csv,json" : "csv,events.csv";
    if (
      parts
        .map((p) => p.suffix)
        .sort()
        .join(",") !== expected
    )
      return reply("failed", task);
    const bytes = parts.reduce((n, p) => n + Buffer.byteLength(p.text), 0);
    const fs = await statfs(root);
    const jobs = [...this.tasks.values()];
    const reserve = Math.max(...jobs.filter((t) => t.device === task.device).map((t) => t.options.freeBytes));
    if (fs.bavail * fs.bsize - bytes < reserve) return reply("space", task);
    const global = Math.min(...jobs.map((t) => t.options.globalBytes));
    if (!first && task.closed.length >= 100000) return reply("quota", task);
    if (bytes > options.taskBytes || jobs.reduce((n, t) => n + (t === task ? 0 : t.bytes), bytes) > global)
      return reply("quota", task);
    if (segment !== task.group.number) {
      if (!task.group.members.size || task.closed.length >= 100000) return reply("quota", task);
      await seal(task.group);
      task.closed.push(task.group);
      task.group = { number: segment, members: new Map() };
    }
    while (task.bytes + bytes > options.taskBytes || jobs.reduce((n, t) => n + t.bytes, bytes) > global) {
      if (!options.cycle || !(await prune(task))) return reply("quota", task);
    }
    if (cmd.eventFile) task.group.eventFile = cmd.eventFile;
    for (const p of parts) await write(task, p.suffix, p.text);
    if (cmd.eventEnd) await seal(task.group);
    task.seq = cmd.seq;
    return reply("written", task);
  }
  private async finish(key: string) {
    const task = this.tasks.get(key);
    if (task) {
      this.tasks.delete(key);
      await seal(task.group);
    }
    return reply("written", task);
  }
  dispose() {
    this.epoch++;
    this.directory = undefined;
    this.tail = this.tail
      .then(async () => {
        for (const key of this.tasks.keys()) await this.finish(key);
      })
      .catch((error) => console.error("Trace close failed", error));
    return this.tail;
  }
}
