import type { TraceFrame } from "@mamep2026/application";
import { newRowId, type TraceProfile } from "@mamep2026/domain";
import type { TracePort, TraceCommand, TraceReply } from "@mamep2026/platform-api";
import type { Capture } from "../capture";
import { csvGroup, type ExportSource } from "../csv";
import { Segment, type Marks } from "./archive";

export type Options = NonNullable<TraceProfile["recording"]>;
type Parts = Extract<TraceCommand, { op: "append" }>["parts"];
export function defaults(mobile: boolean): Options {
  return {
    format: "mtrace",
    split: "size",
    mb: mobile ? 50 : 100,
    minutes: 60,
    limit: mobile ? 1 : 10,
    global: mobile ? 5 : 50,
    free: mobile ? 2 : 5,
    policy: "memory",
    reuse: true,
  };
}
function csvParts(
  source: ExportSource,
  id: string,
  segment: number,
  first: boolean,
  failures: Set<string>,
): Parts {
  const group = csvGroup(source, id, failures);
  const parts: Parts = [];
  for (const file of group) {
    const suffix = file.suggestedName.endsWith(".json")
      ? "json"
      : file.suggestedName.endsWith(".events.csv")
        ? "events.csv"
        : "csv";
    if (!first && suffix === "json") continue;
    const text = first ? file.content : file.content.slice(file.content.indexOf("\r\n") + 2);
    parts.push({
      suffix,
      text: suffix === "json" ? JSON.stringify({ ...JSON.parse(text), segment, last: null }) : text,
    });
  }
  return parts;
}
class Writer {
  port: TracePort;
  key = "record-" + newRowId();
  options: Options;
  failed = false;
  private seq = 0;
  private segment = 0;
  private handler: Segment | null = null;
  private start = 0;
  private bytes = 0;
  private schema = "";
  private failures = new Set<string>();
  constructor(port: TracePort, options: Options) {
    this.port = port;
    this.options = options;
  }
  async append(parts: Parts) {
    const reply = await this.port({
      op: "append",
      version: 1,
      key: this.key,
      seq: ++this.seq,
      segment: this.segment,
      parts,
    });
    if (reply.state !== "written") throw Error(reply.state);
    this.bytes += parts.reduce((sum, p) => sum + new TextEncoder().encode(p.text).length, 0);
    return reply;
  }
  async seal() {
    if (this.handler && !this.failed) await this.append([{ suffix: "mtrace", text: this.handler.end() }]);
    this.handler = null;
  }
  async write(source: ExportSource, marks: Marks) {
    const o = this.options;
    const current = source.rows[0]?.elapsed ?? 0;
    const schema = JSON.stringify([
      source.format,
      source.channels.map((c) => [c.id, c.name, c.unit, c.scale, c.offset]),
    ]);
    const rotate =
      !this.segment ||
      (o.format === "csv" && schema !== this.schema) ||
      (o.split === "size" && this.bytes >= o.mb * 1048576) ||
      (o.split === "time" && current - this.start >= o.minutes * 60000);
    if (rotate) {
      await this.seal();
      this.start = current;
      this.segment++;
      this.bytes = 0;
      this.schema = schema;
      if (o.format === "mtrace") this.handler = new Segment(this.key + "-" + this.segment, this.segment);
    }
    const parts: Parts = this.handler
      ? [{ suffix: "mtrace", text: this.handler.encode(source, marks) }]
      : csvParts(source, this.key + "-" + this.segment, this.segment, rotate, this.failures);
    return this.append(parts);
  }
}
export class Recorder {
  state: TraceReply["state"] | "idle" | "opening" | "closing" = "idle";
  bytes = 0;
  committed = 0;
  first = 0;
  private writer: Writer | null = null;
  private retiring = false;
  private tick: ReturnType<typeof setTimeout> | undefined;
  private buffer: TraceFrame[] = [];
  private source: ExportSource | null = null;
  private deadline = Infinity;
  private tail = Promise.resolve();
  private queued = 0;
  private confirmed = "";
  private submitted = 0;
  get backlog() {
    return this.submitted + this.buffer.length;
  }
  covers(task: string, first: number, end: number) {
    return (
      this.state === "idle" &&
      this.first > 0 &&
      this.first <= first &&
      end === this.committed &&
      this.confirmed === this.capture.journal.token(task, this.first, end)
    );
  }
  private capture: Capture;
  private notify: () => void;
  marks: Marks = { clock: "wall", a: null, b: null, range: null };
  constructor(capture: Capture, notify: () => void) {
    this.capture = capture;
    this.notify = notify;
  }
  setMarks(marks: Marks) {
    this.marks = marks;
  }
  get busy() {
    return this.retiring || !!this.writer || this.state === "closing" || this.state === "opening";
  }
  get running() {
    return this.state === "written" && !!this.writer;
  }
  async open(port: TracePort, options: Options, label: string) {
    if (this.busy || !this.capture.active) return;
    const writer = new Writer(port, options);
    this.writer = writer;
    this.confirmed = "";
    this.bytes = this.committed = this.first = 0;
    this.deadline = Infinity;
    this.state = "opening";
    this.notify();
    const gb = (n: number) => Math.ceil(n * 1073741824);
    try {
      const result = await port({
        op: "open",
        version: 1,
        key: writer.key,
        label: label.slice(0, 160),
        taskBytes: gb(options.limit),
        globalBytes: gb(options.global),
        freeBytes: gb(options.free),
        format: options.format,
        cycle: options.policy === "cycle",
        reuse: options.reuse,
      });
      if (this.writer !== writer) return;
      this.state = result.state;
      if (!this.running) this.writer = null;
    } catch {
      if (this.writer === writer) {
        this.writer = null;
        this.state = "failed";
      }
    }
    this.notify();
  }
  push(row: TraceFrame) {
    if (!this.running) return;
    const { profile, channels, taskId, sheetId } = this.capture;
    if (!profile) return;
    if (
      this.source &&
      (this.source.channels !== channels || this.source.profile !== profile || row.elapsed >= this.deadline)
    )
      this.flush();
    if (!this.running) return;
    if (!this.buffer.length) {
      if (
        this.writer?.options.split === "time" &&
        (this.deadline === Infinity || row.elapsed >= this.deadline)
      )
        this.deadline = row.elapsed + this.writer.options.minutes * 60000;
      this.source = {
        profile,
        channels,
        sheetId,
        taskId,
        format: profile.format,
        stats: false,
        rows: this.buffer,
        events: [],
      };
      this.tick = setTimeout(() => this.flush(), 1000);
    }
    this.buffer.push(row);
    if (this.buffer.length >= 32) this.flush();
  }
  flush() {
    clearTimeout(this.tick);
    const writer = this.writer,
      source = this.source;
    this.buffer = [];
    this.source = null;
    if (!writer || !source || !source.rows.length) return;
    if (this.queued >= 8) {
      this.fail(writer, Error("quota"));
      return;
    }
    const first = source.rows[0]?.no ?? 0;
    source.events = this.capture.journal.allNotes.filter((e) => e.no >= first);
    const marks = this.marks;
    const token = this.capture.journal.token(source.taskId, 0, source.rows.at(-1)?.no ?? 0);
    this.queued++;
    this.submitted += source.rows.length;
    this.tail = this.tail
      .then(async () => {
        if (writer.failed) return;
        const reply = await writer.write(source, marks);
        this.bytes = reply.bytes;
        this.committed = source.rows.at(-1)?.no ?? 0;
        this.first = reply.firstSegment > 1 ? Infinity : this.first || first;
        if (
          writer.options.format === "mtrace" &&
          this.capture.journal.token(source.taskId, 0, this.committed) === token
        )
          this.confirmed = this.capture.journal.token(source.taskId, this.first, this.committed);
      })
      .catch((error: unknown) => this.fail(writer, error))
      .finally(() => {
        this.queued--;
        this.submitted -= source.rows.length;
        this.notify();
      });
  }
  private fail(writer: Writer, error: unknown) {
    writer.failed = true;
    this.state =
      error instanceof Error && error.message === "space"
        ? "space"
        : error instanceof Error && error.message === "quota"
          ? "quota"
          : "failed";
    this.stop();
    if (writer.options.policy === "stop" && this.capture.active) this.capture.stop();
    this.notify();
  }
  stop(cancel = false) {
    const writer = this.writer;
    if (!writer) return;
    if (cancel) writer.failed = true;
    if (!writer.failed) this.flush();
    if (!this.writer) return;
    this.retiring = true;
    this.writer = null;
    this.buffer = [];
    this.source = null;
    clearTimeout(this.tick);
    if (!writer.failed) this.state = "closing";
    this.tail = this.tail
      .then(async () => {
        let reply: TraceReply;
        try {
          await writer.seal();
        } finally {
          reply = await writer.port({ op: "close", version: 1, key: writer.key });
        }
        if (reply.state !== "written") throw Error("close");
        if (!writer.failed) this.state = "idle";
      })
      .catch(() => {
        this.state = "failed";
      })
      .finally(() => {
        this.retiring = false;
        this.notify();
      });
  }
}
