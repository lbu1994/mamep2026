import { downloadAndUnzipVSCode } from "@vscode/test-electron";
import { VSCODE_TEST_CACHE_PATH } from "./vscode-test-cache.mjs";

// All projects in this run use the same production VSCode executable.
export default async function prepareVSCode() {
  process.env.MAMEP_VSCODE_EXECUTABLE ??= await downloadAndUnzipVSCode({
    version: process.env.MAMEP_VSCODE_VERSION ?? "stable",
    cachePath: VSCODE_TEST_CACHE_PATH,
  });
}
