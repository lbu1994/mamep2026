import { builtinModules } from "node:module";
import { toPosixPath, parsePackageSpecifier } from "./module-references.mjs";

export const NODE_BUILTINS = new Set(
  builtinModules.flatMap((moduleName) => [
    moduleName,
    moduleName.startsWith("node:") ? moduleName.slice("node:".length) : `node:${moduleName}`,
  ]),
);

const HOST_MODULE_NAMES = new Set(["electron", "vscode", "serialport"]);

const PLATFORM_HOST_PACKAGES = new Set([
  "@mamep2026/platform-android",
  "@mamep2026/platform-node",
  "@mamep2026/platform-web",
  "@mamep2026/platform-winform",
]);

/**
 * 平台无关层只依赖契约与领域包。Host 适配器只能由各运行端 composition root 装配。
 * `platform-api` 是纯契约包，保留在允许集合内。
 */
const PLATFORM_AGNOSTIC_PACKAGES = new Set([
  "@mamep2026/application",
  "@mamep2026/communication",
  "@mamep2026/data-conversion",
  "@mamep2026/domain",
  "@mamep2026/logging",
  "@mamep2026/platform-api",
  "@mamep2026/plugin-api",
  "@mamep2026/protocol-modbus",
  "@mamep2026/register-table",
  "@mamep2026/ui",
  "@mamep2026/ui-theme",
  "@mamep2026/workspace",
]);

function isCapacitorModule(packageName) {
  return packageName?.startsWith("@capacitor/") ?? false;
}

/**
 * 平台 API 泄漏策略。返回 null 表示边界允许。
 */
export function findPlatformBoundaryViolation({ packageName, relativePath, specifier }) {
  const parsed = parsePackageSpecifier(specifier);
  const importedPackage = parsed?.packageName ?? null;
  const normalizedPath = toPosixPath(relativePath);
  const importsNodeBuiltin =
    specifier.startsWith("node:") ||
    (importedPackage !== null && NODE_BUILTINS.has(importedPackage));
  const importsHostModule =
    importedPackage !== null &&
    (HOST_MODULE_NAMES.has(importedPackage) ||
      isCapacitorModule(importedPackage) ||
      PLATFORM_HOST_PACKAGES.has(importedPackage));

  if (PLATFORM_AGNOSTIC_PACKAGES.has(packageName)) {
    if (importsNodeBuiltin) {
      return {
        code: "PLATFORM_BOUNDARY_VIOLATION",
        message: "平台无关层不得直接引用 Node.js 内置模块",
      };
    }
    if (importsHostModule) {
      return {
        code: "PLATFORM_BOUNDARY_VIOLATION",
        message: "平台无关层不得直接引用平台 Host 或宿主 API",
      };
    }
  }

  if (packageName === "@mamep2026/web") {
    if (importsNodeBuiltin) {
      return {
        code: "PLATFORM_BOUNDARY_VIOLATION",
        message: "共享 Web 渲染器不得直接引用 Node.js 内置模块",
      };
    }
    if (
      importedPackage === "electron" ||
      importedPackage === "vscode" ||
      importedPackage === "serialport" ||
      importedPackage === "@mamep2026/platform-node" ||
      isCapacitorModule(importedPackage)
    ) {
      return {
        code: "PLATFORM_BOUNDARY_VIOLATION",
        message: "Web 渲染器只能经平台工厂或白名单桥访问宿主能力，不得直连宿主 API",
      };
    }
  }

  if (packageName === "@mamep2026/platform-web") {
    if (importsNodeBuiltin || importsHostModule) {
      return {
        code: "PLATFORM_BOUNDARY_VIOLATION",
        message: "platform-web 只允许浏览器 Web 能力",
      };
    }
  }

  return checkHostAdapter({ packageName, normalizedPath, importsNodeBuiltin, importedPackage });
}

function checkHostAdapter({ packageName, normalizedPath, importsNodeBuiltin, importedPackage }) {
  if (
    packageName === "@mamep2026/platform-android" ||
    packageName === "@mamep2026/platform-winform"
  ) {
    if (
      importsNodeBuiltin ||
      importedPackage === "electron" ||
      importedPackage === "vscode" ||
      importedPackage === "serialport" ||
      (packageName === "@mamep2026/platform-android" &&
        importedPackage === "@mamep2026/platform-winform") ||
      (packageName === "@mamep2026/platform-winform" && isCapacitorModule(importedPackage)) ||
      importedPackage === "@mamep2026/platform-node"
    ) {
      return {
        code: "PLATFORM_BOUNDARY_VIOLATION",
        message: "Invalid native host dependency",
      };
    }
  }

  if (packageName === "@mamep2026/platform-node") {
    if (
      importedPackage === "electron" ||
      importedPackage === "vscode" ||
      importedPackage === "@mamep2026/platform-web" ||
      importedPackage === "@mamep2026/platform-android" ||
      importedPackage === "@mamep2026/platform-winform" ||
      isCapacitorModule(importedPackage)
    ) {
      return {
        code: "PLATFORM_BOUNDARY_VIOLATION",
        message: "platform-node 不得引用其他运行端适配器",
      };
    }
    if (importedPackage === "serialport" && normalizedPath !== "src/serial/real-serial-port.ts") {
      return {
        code: "PLATFORM_BOUNDARY_VIOLATION",
        message: "serialport 必须封装在 src/serial/real-serial-port.ts",
      };
    }
  }

  if (
    packageName === "@mamep2026/vscode-extension" &&
    normalizedPath.startsWith("src/webview/") &&
    (importsNodeBuiltin ||
      importedPackage === "electron" ||
      importedPackage === "serialport" ||
      importedPackage === "@mamep2026/platform-node")
  ) {
    return {
      code: "PLATFORM_BOUNDARY_VIOLATION",
      message: "VSCode Webview 只能经 HostMessage 白名单桥访问扩展宿主",
    };
  }

  return null;
}
