import { fileURLToPath } from "node:url";

// VSCode e2e 统一缓存目录：run-e2e.mjs（@vscode/test-electron 启动测试宿主）与
// prepare-storage-vscode.mjs（插件存储专项全局准备）共用这一份下载，避免同一版本
// 被分别下载到包内与仓库根两个 .vscode-test。
export const VSCODE_TEST_CACHE_PATH = fileURLToPath(
  new URL("../.vscode-test/", import.meta.url),
);
