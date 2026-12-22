import { parsePluginDistributionJson } from "@mamep2026/plugin-api/host";
import type { useManagerState } from "./usePluginManager";
import type { usePluginSource } from "./usePluginSource";
import type { usePluginBundle } from "./usePluginBundle";
import type { useManifestInstall } from "./useManifestInstall";

export function usePluginFile(
  managerStateModel: ReturnType<typeof useManagerState>,
  pluginBundleModel: ReturnType<typeof usePluginBundle>,
  pluginSourceModel: ReturnType<typeof usePluginSource>,
  manifestInstallModel: ReturnType<typeof useManifestInstall>,
) {
  const { message, t, host, fileInputRef } = managerStateModel;
  const { handlePluginBundle } = pluginBundleModel;
  const { handlePluginSourceText } = pluginSourceModel;
  const { handleManifestText } = manifestInstallModel;
  /** Route a validated JSON package or bundle, retaining integrity metadata for execution. */
  const handlePluginFileText = (text: string): void => {
    const parsed = parsePluginDistributionJson(text);
    if (!parsed.ok) {
      try {
        const input: unknown = JSON.parse(text);
        if (
          input &&
          typeof input === "object" &&
          !("format" in input) &&
          "addressSpaces" in input
        ) {
          void handlePluginSourceText(text);
          return;
        }
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
      message.error(t(parsed.error.userMessageKey));
      return;
    }
    if (parsed.value.format === "mamep-plugin-bundle") {
      void handlePluginBundle(parsed.value);
      return;
    }
    if (parsed.value.resources !== undefined) {
      void handlePluginSourceText(text);
      return;
    }
    handleManifestText(parsed.value.manifest);
  };

  /** 安装入口：按能力矩阵路由——file=桌面端文件对话框 / upload=浏览器客户端文件选择。 */
  const handleInstallClick = async (): Promise<void> => {
    if (host === null) return;
    const capability = host.capabilities.pluginInstall;
    if (capability === "unsupported") {
      message.error(t("plugins.installUnsupported"));
      return;
    }
    if (capability === "file") {
      const result = await host.openTextFile({
        suggestedName: "plugin-manifest.json",
      });
      if (!result.ok) {
        message.error(t(result.error.userMessageKey));
        return;
      }
      const content = result.value.content;
      if (content === null) {
        // 用户取消打开对话框：非错误。
        return;
      }
      handlePluginFileText(content);
      return;
    }
    // upload：浏览器客户端文件选择（隐藏 input）。
    fileInputRef.current?.click();
  };

  const handleFileInput = (event: React.ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    // 允许重复选择同一文件。
    event.target.value = "";
    if (file === undefined) return;
    void file.text().then(handlePluginFileText);
  };

  return { handleInstallClick, handleFileInput };
}
