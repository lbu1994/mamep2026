/** 插件作者的公共入口。宿主负责安装时的运行时校验。 */
import type { z } from "zod";
import type { contributionSchemas } from "./contributions/builtin-contribution-points";
import type {
  PluginManifest as Manifest,
  PLUGIN_API_VERSION,
} from "./manifest/manifest";

export type {
  SimulationGenerator,
  SimulationGenerationRequest,
} from "./runtime/simulation";
export type PluginContributions = {
  [K in keyof typeof contributionSchemas]?: z.input<
    (typeof contributionSchemas)[K]
  >;
};
export type PluginManifest = Omit<Manifest, "contributes" | "apiVersion"> & {
  apiVersion: typeof PLUGIN_API_VERSION;
  contributes: PluginContributions;
};
export function definePlugin(manifest: PluginManifest): PluginManifest {
  return manifest;
}
export { PLUGIN_API_VERSION } from "./manifest/manifest";
export type { PluginCommand, PluginMenu } from "./contributions/builtin-contribution-points";
export type {
  PluginContext,
  SyncContributionContext,
  CommandContext,
  PluginCodecReadRequest,
  PluginCodecWriteRequest,
  PluginCodecWriteEntry,
  PluginCodecDecodedResponse,
  PluginCodecExpect,
  PluginFrameParser,
  PluginModbusPduCodec,
  PluginFullFrameCodec,
  PluginRegisteredCodec,
} from "./runtime/lifecycle";
export type {
  AddressAliasContext,
  AddressAliasHandlers,
} from "./contributions/address-alias";
export type {
  PluginDataTypeContext,
  PluginDataTypeHandlers,
  PluginDataTypeParsed,
} from "./contributions/data-type";
export type { PluginCommunicationApi } from "./communication/plugin-communication-api";
export type { PermissionId } from "./permissions/permissions";
export * from "./resources/binary";
export { isPageThemeSnapshot, type PageThemeSnapshot } from "./contributions/page-theme";
export type { PageContribution, PageKeyBinding, PageNotificationType } from "./contributions/pages";
export {
  devicePduSchema,
  type DevicePdu,
} from "./communication/device-transfer";

export type {
  DeviceDescription,
  DeviceRegisterDefinition,
  DeviceCategory,
  DeviceAddressSpace,
} from "@mamep2026/domain";
