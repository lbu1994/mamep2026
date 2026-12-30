import type { ViewDefinition } from "./model";

export const title = (en: string, zh = en) => ({ "en-US": en, "zh-CN": zh });

export function localize(value: ViewDefinition["title"], language: string) {
  return language.startsWith("zh")
    ? (value["zh-CN"] ?? value["en-US"])
    : value["en-US"];
}

export const messages = {
  on: title("On", "开"),
  off: title("Off", "关"),
  inputSection: title("Input", "输入"),
  parameters: title("Parameters", "参数"),
  results: title("Results", "计算结果"),
  textLimit: title("Up to 1 MiB", "最大 1 MiB"),
  fileLimit: title("Up to 50 MiB", "最大 50 MiB"),
  dropFile: title("Drop a file here", "将文件拖到这里"),
  awaitingInput: title("Not calculated", "尚未计算"),
  resultReady: title("Calculated", "已计算"),
  calculating: title("Calculating…", "计算中…"),
  calculate: title("Calculate", "计算"),
  cancel: title("Cancel", "取消"),
  clear: title("Clear", "清空"),
  copy: title("Copy", "复制"),
  chooseFile: title("Choose File", "选择文件"),
  fileSize: title("{{size}} bytes", "{{size}} 字节"),
  selectFile: title("Choose a file first.", "请先选择文件。"),
  fileFailed: title(
    "Could not read the file. Choose a readable file up to 50 MiB.",
    "无法读取文件，请选择不超过 50 MiB 的可读文件。",
  ),
  calculationFailed: title("Calculation failed. Try again.", "计算失败，请重试。"),
  configurationFailed: title(
    "Could not apply the CRC parameters.",
    "无法应用 CRC 参数。",
  ),
  saveFailed: title(
    "Could not save the input and parameters to the workspace.",
    "无法将输入和参数保存到工作区。",
  ),
  fileUnavailable: title(
    "File access is unavailable or not authorized.",
    "文件读取不可用或尚未授权。",
  ),
  textTooLarge: title(
    "Text exceeds 1 MiB. Use a file instead.",
    "文本超过 1 MiB，请改用文件。",
  ),
  copyFailed: title(
    "Could not copy. Select the result and copy it manually.",
    "复制失败，请选中结果手动复制。",
  ),
};

export class CalculatorError extends Error {
  readonly text: ReturnType<typeof title>;

  constructor(en: string, zh: string) {
    super(en);
    this.text = title(en, zh);
  }
}
