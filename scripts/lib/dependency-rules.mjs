import path from "node:path";
import {
  toPosixPath,
  isInside,
  extractModuleReferences,
  parsePackageSpecifier,
  isRuntimeSource,
} from "./module-references.mjs";
import { NODE_BUILTINS, findPlatformBoundaryViolation } from "./platform-boundaries.mjs";

/**
 * 这些依赖不来自静态 import，但会被最终产物或原生容器直接消费。
 * 其余未使用的 production dependency 都视为清单漂移。
 */
const RUNTIME_DEPENDENCY_ALLOWLIST = new Map([
  ["@mamep2026/android", new Set(["@capacitor/android", "@capacitor/app", "@capacitor/core"])],
  // VSCode 的 esbuild 将 serialport 保持 external，发布时必须从 node_modules 安装。
  ["@mamep2026/vscode-extension", new Set(["serialport"])],
]);

const TEST_HOST_MODULES = new Map([["@mamep2026/e2e-vscode", new Set(["vscode"])]]);

export function collectViolation(violations, violation) {
  violations.push(violation);
}

export function collectReferences({
  sourceFiles,
  directory,
  root,
  violations,
  manifest,
  isTestWorkspace,
  usedByProductionSource,
  moduleReferences,
}) {
  for (const sourceFile of sourceFiles) {
    const relativeSource = toPosixPath(path.relative(directory, sourceFile));
    const relativeDisplay = toPosixPath(path.relative(root, sourceFile));
    for (const reference of extractModuleReferences(sourceFile)) {
      const { specifier, typeOnly } = reference;
      if (specifier.startsWith(".")) {
        const resolved = path.resolve(path.dirname(sourceFile), specifier);
        if (!isInside(directory, resolved)) {
          collectViolation(violations, {
            code: "CROSS_PACKAGE_RELATIVE_IMPORT",
            packageName: manifest.name,
            file: relativeDisplay,
            specifier,
            message: "cross-package relative imports bypass public package exports",
          });
        }
        continue;
      }

      const parsed = parsePackageSpecifier(specifier);
      if (parsed === null) continue;
      const { packageName: importedName, subpath } = parsed;
      if (importedName === manifest.name) continue;
      if (!isTestWorkspace && isRuntimeSource(relativeSource)) {
        usedByProductionSource.add(importedName);
      }
      moduleReferences.push({
        specifier,
        importedName,
        subpath,
        typeOnly,
        relativeDisplay,
        isRuntime: !isTestWorkspace && isRuntimeSource(relativeSource),
      });
    }
  }
}

export function checkImports({
  moduleReferences,
  manifest,
  allDeclared,
  productionDependencies,
  peerDependencies,
  optionalDependencies,
  developmentDependencies,
  violations,
  byName,
}) {
  for (const reference of moduleReferences) {
    const { importedName, subpath, typeOnly, relativeDisplay, isRuntime } = reference;
    const isNodeBuiltin =
      reference.specifier.startsWith("node:") || NODE_BUILTINS.has(importedName);
    const isHostProvided =
      (importedName === "vscode" && manifest.name === "@mamep2026/vscode-extension") ||
      (importedName === "electron" && manifest.name === "@mamep2026/electron") ||
      TEST_HOST_MODULES.get(manifest.name)?.has(importedName) === true;

    if (!isNodeBuiltin && !isHostProvided && !allDeclared.has(importedName)) {
      collectViolation(violations, {
        code: "MISSING_DEPENDENCY",
        packageName: manifest.name,
        file: relativeDisplay,
        specifier: reference.specifier,
        message: `missing dependency declaration for ${importedName}`,
      });
    } else if (
      !isNodeBuiltin &&
      !isHostProvided &&
      isRuntime &&
      !typeOnly &&
      !productionDependencies.has(importedName) &&
      !peerDependencies.has(importedName) &&
      !optionalDependencies.has(importedName) &&
      developmentDependencies.has(importedName)
    ) {
      collectViolation(violations, {
        code: "RUNTIME_DEV_DEPENDENCY",
        packageName: manifest.name,
        file: relativeDisplay,
        specifier: reference.specifier,
        message: `${importedName} is used by production code but only declared in devDependencies`,
      });
    }

    const importedWorkspacePackage = byName.get(importedName);
    if (importedWorkspacePackage !== undefined && !isNodeBuiltin) {
      const exportsField = importedWorkspacePackage.manifest.exports;
      const exportKey = subpath === "" ? "." : `./${subpath}`;
      if (
        exportsField !== undefined &&
        typeof exportsField === "object" &&
        !(exportKey in exportsField)
      ) {
        collectViolation(violations, {
          code: "NON_EXPORTED_WORKSPACE_SUBPATH",
          packageName: manifest.name,
          file: relativeDisplay,
          specifier: reference.specifier,
          message: `${importedName} does not export ${exportKey}`,
        });
      }
    }
  }
}

export function checkDeclarations({
  allDeclared,
  manifest,
  byName,
  violations,
  relativeManifest,
  productionDependencies,
  usedByProductionSource,
  isTestWorkspace,
}) {
  for (const dependency of allDeclared) {
    const declaration = manifest.dependencies?.[dependency];
    if (declaration === "workspace:*" && !byName.has(dependency)) {
      collectViolation(violations, {
        code: "INVALID_WORKSPACE_DEPENDENCY",
        packageName: manifest.name,
        file: relativeManifest,
        specifier: dependency,
        message: `${dependency} is declared as a workspace package but is not in the workspace`,
      });
    }
  }

  const allowlisted = RUNTIME_DEPENDENCY_ALLOWLIST.get(manifest.name) ?? new Set();
  for (const dependency of productionDependencies) {
    if (
      !isTestWorkspace &&
      !usedByProductionSource.has(dependency) &&
      !allowlisted.has(dependency)
    ) {
      collectViolation(violations, {
        code: "UNUSED_RUNTIME_DEPENDENCY",
        packageName: manifest.name,
        file: relativeManifest,
        specifier: dependency,
        message: `${dependency} is declared in dependencies but has no production-source import or explicit packaging use`,
      });
    }
  }
}

export function checkPlatforms({
  sourceFiles,
  directory,
  root,
  isTestWorkspace,
  manifest,
  violations,
}) {
  for (const sourceFile of sourceFiles) {
    const relativeSource = toPosixPath(path.relative(directory, sourceFile));
    const relativeDisplay = toPosixPath(path.relative(root, sourceFile));
    if (isTestWorkspace || !isRuntimeSource(relativeSource)) continue;
    for (const reference of extractModuleReferences(sourceFile)) {
      const boundaryViolation = findPlatformBoundaryViolation({
        packageName: manifest.name,
        relativePath: relativeSource,
        specifier: reference.specifier,
      });
      if (boundaryViolation !== null) {
        collectViolation(violations, {
          ...boundaryViolation,
          packageName: manifest.name,
          file: relativeDisplay,
          specifier: reference.specifier,
        });
      }
    }
  }
}
