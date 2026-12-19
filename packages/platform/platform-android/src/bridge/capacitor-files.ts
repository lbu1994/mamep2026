import { registerPlugin } from "@capacitor/core";
import type { AndroidFileBridge } from "./file-bridge-contract";

export const MAMEP_FILES_PLUGIN_NAME = "MamepFiles";

/** Register only from the Android composition root; other platforms never load Capacitor. */
export function createCapacitorFileBridge(): AndroidFileBridge {
  const plugin = registerPlugin<AndroidFileBridge>(MAMEP_FILES_PLUGIN_NAME);
  return {
    openTextFile: (options) => plugin.openTextFile(options),
    saveTextFile: (options) => plugin.saveTextFile(options),
  };
}
