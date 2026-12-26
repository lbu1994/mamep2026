import { newRowId, type TraceProfile } from "@mamep2026/domain";
import type { AppHost } from "../../../../host/host";
import { defaults } from "../history/recorder";
import type { TriggerInfo } from "../history/archive";

export function captureName(name: string, info: TriggerInfo) {
  const stamp = new Date(info.a.timestamp)
    .toISOString()
    .slice(0, 23)
    .replace(/[-:]/g, "")
    .replace(/[T.]/g, "_");
  return (
    name.replace(/[^\p{L}\p{N}_-]/gu, "_").slice(0, 80) +
    "_" +
    stamp +
    "_T" +
    String(info.ordinal).padStart(4, "0")
  );
}
export interface Target {
  write: (name: string, content: string, signal: AbortSignal) => Promise<void>;
  close: () => Promise<void>;
}

export async function chooseTarget(host: AppHost, profile: TraceProfile): Promise<Target> {
  const port = host.traceDisk;
  if (!port) {
    if (!host.pickTraceFolder) throw Error("unavailable");
    const save = await host.pickTraceFolder();
    return {
      write: (name, content, signal) => save(name + ".mtrace", content, signal),
      close: async () => {},
    };
  }
  const settings = profile.recording ?? defaults(false);
  const key = "events-" + newRowId();
  const gb = (value: number) => Math.ceil(value * 1073741824);
  const reply = await port({
    version: 1,
    key,
    op: "open",
    label: profile.name,
    format: "mtrace",
    freeBytes: gb(settings.free),
    globalBytes: gb(settings.global),
    taskBytes: gb(settings.limit),
    cycle: false,
    reuse: settings.reuse,
  });
  if (reply.state !== "written") throw Error(reply.state);
  let seq = 0,
    segment = 0;
  return {
    async write(eventFile, content, signal) {
      segment++;
      for (let i = 0; i < content.length;) {
        signal.throwIfAborted();
        let end = Math.min(i + 1048576, content.length);
        if (end < content.length && /[\uD800-\uDBFF]/.test(content.charAt(end - 1))) end--;
        const result = await port({
          op: "append",
          version: 1,
          key,
          seq: ++seq,
          segment,
          eventFile,
          eventEnd: end === content.length,
          parts: [{ suffix: "mtrace", text: content.slice(i, end) }],
        });
        if (result.state !== "written") throw Error(result.state);
        i = end;
      }
    },
    async close() {
      const result = await port({ op: "close", version: 1, key });
      if (result.state !== "written") throw Error(result.state);
    },
  };
}
