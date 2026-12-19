import { execFileSync } from "node:child_process";
import fs from "node:fs";
export function repositoryFiles(root = process.cwd()) {
  const output = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: root, encoding: "utf8" },
  );
  return new Set(
    output
      .split("\0")
      .filter((file) => file && fs.existsSync(root + "/" + file))
      .sort(),
  );
}
