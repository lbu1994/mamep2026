import { downloadAndUnzipVSCode } from "@vscode/test-electron";
import { fileURLToPath } from "node:url";

// All projects in this run use the same production VSCode executable.
export default async function prepareVSCode() {
  process.env.MAMEP_VSCODE_EXECUTABLE ??= await downloadAndUnzipVSCode({
    version: process.env.MAMEP_VSCODE_VERSION ?? "stable",
    cachePath: fileURLToPath(
      new URL("../../../.vscode-test/", import.meta.url),
    ),
  });
}
