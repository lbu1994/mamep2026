import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";

/** Host-only file access. Paths originate from a native file picker. */
export interface WorkspaceFiles {
  read(path: string): Promise<string | null>;
  commit(
    path: string,
    expected: string | null,
    content: string | null,
    backup?: string | null,
    expectedBackup?: string | null,
  ): Promise<void>;
}

export class WorkspaceConflict extends Error {
  constructor() {
    super(
      "The workspace changed outside this panel. Export edits from Settings, then close and reopen the panel before saving again.",
    );
  }
}

/** Preserve every source byte, including invalid UTF-8, in revision checks and archives. */
export function encodeText(text: string): string {
  return Buffer.from(text, "utf8").toString("base64");
}

export function decodeText(bytes: string): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(
    Buffer.from(bytes, "base64"),
  );
}

export function contentDigest(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

async function read(path: string): Promise<string | null> {
  try {
    return (await fs.readFile(path)).toString("base64");
  } catch (cause) {
    if (
      typeof cause === "object" &&
      cause !== null &&
      "code" in cause &&
      cause.code === "ENOENT"
    )
      return null;
    throw cause;
  }
}

async function replace(path: string, bytes: string): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, Buffer.from(bytes, "base64"), { flag: "wx" });
    // Never delete the destination to make a failed rename succeed.
    await fs.rename(temporary, path);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

export const workspaceFiles: WorkspaceFiles = {
  read,
  async commit(path, expected, content, backup, expectedBackup) {
    // Serialize cooperating windows. A stale lock is reported, never removed automatically.
    const lockPath = `${path}.mamep-lock`;
    const lock = await fs.open(lockPath, "wx");
    try {
      if ((await read(path)) !== expected) throw new WorkspaceConflict();
      if (expectedBackup !== undefined && (await read(`${path}.bak`)) !== expectedBackup) throw new WorkspaceConflict();
      if (backup !== undefined && backup !== null)
        await replace(`${path}.bak`, backup);
      // Check again after backup I/O to catch external editors that ignore our lock.
      if ((await read(path)) !== expected) throw new WorkspaceConflict();
      if (content === null) await fs.rm(path, { force: true });
      else if (content !== expected) await replace(path, content);
      // Keep the last valid backup until the replacement has succeeded.
      if (backup === null) await fs.rm(`${path}.bak`, { force: true });
    } finally {
      await lock.close();
      await fs.unlink(lockPath);
    }
  },
};
