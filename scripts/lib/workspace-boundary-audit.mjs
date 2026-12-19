import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toPosixPath } from "./module-references.mjs";
import {
  collectViolation,
  collectReferences,
  checkImports,
  checkDeclarations,
  checkPlatforms,
} from "./dependency-rules.mjs";
export {
  extractModuleReferences,
  parsePackageSpecifier,
  isRuntimeSource,
} from "./module-references.mjs";
export { findPlatformBoundaryViolation } from "./platform-boundaries.mjs";

const SOURCE_FILE_PATTERN = /\.(?:[cm]?[jt]sx?)$/;

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function readWorkspacePatterns(root) {
  const workspaceFile = path.join(root, "pnpm-workspace.yaml");
  if (!fs.existsSync(workspaceFile)) {
    throw new Error(`missing workspace file: ${workspaceFile}`);
  }
  const patterns = [];
  let inPackages = false;
  for (const line of fs.readFileSync(workspaceFile, "utf8").split(/\r?\n/)) {
    if (/^packages:\s*$/.test(line)) {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    if (/^\S/.test(line)) break;
    const match = /^\s*-\s*["']?([^"']+)["']?\s*$/.exec(line);
    if (match?.[1] !== undefined) patterns.push(match[1]);
  }
  if (patterns.length === 0) {
    throw new Error("pnpm-workspace.yaml has no package patterns");
  }
  return patterns;
}

function expandWorkspacePattern(root, pattern) {
  let directories = [root];
  for (const part of pattern.split("/")) {
    if (part !== "*" && part.includes("*")) {
      throw new Error(`unsupported workspace pattern: ${pattern}`);
    }
    directories = directories.flatMap((base) => {
      if (part !== "*") return [path.resolve(base, part)];
      if (!fs.existsSync(base)) return [];
      return fs
        .readdirSync(base, { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isDirectory() && entry.name !== "node_modules" && !entry.name.startsWith("."),
        )
        .map((entry) => path.join(base, entry.name));
    });
  }
  return directories.filter((directory) => fs.existsSync(path.join(directory, "package.json")));
}

/**
 * 返回根应用包与 pnpm workspace 包。根包保留在审计内，避免根清单继续掩盖
 * 子包漏声明或保留已迁移到子包的重复 production dependency。
 */
export function discoverWorkspacePackages(root, files) {
  const directories = new Set([root]);
  for (const pattern of readWorkspacePatterns(root)) {
    for (const directory of expandWorkspacePattern(root, pattern)) {
      if (
        !files ||
        files.has(toPosixPath(path.relative(root, path.join(directory, "package.json"))))
      ) {
        directories.add(directory);
      }
    }
  }
  return [...directories]
    .sort((left, right) => left.localeCompare(right))
    .map((directory) => {
      const manifestPath = path.join(directory, "package.json");
      return {
        directory,
        manifestPath,
        manifest: readJson(manifestPath),
      };
    });
}

function collectSourceFiles(directory, root) {
  const files = [];
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const candidate = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (
          !["node_modules", "obj", "bin", "dist", "release", "coverage", ".turbo"].includes(
            entry.name,
          )
        )
          visit(candidate);
      } else if (SOURCE_FILE_PATTERN.test(entry.name)) {
        files.push(candidate);
      }
    }
  };
  for (const child of fs.readdirSync(directory, { withFileTypes: true })) {
    if (child.isFile() && SOURCE_FILE_PATTERN.test(child.name)) {
      files.push(path.join(directory, child.name));
    }
  }
  const sourceRoots = ["src", "scripts", "helpers"];
  // 根目录的 tests/* 是独立 workspace 包，根包审计不能递归吞并它们。
  if (directory !== root)
    sourceRoots.push("tests", "tests-real", "real", "production-perf", "unit", "fixtures", "types");
  else {
    sourceRoots.push("tools", "tooling/architecture");
    const plugins = path.join(root, "plugins");
    if (fs.existsSync(plugins)) {
      for (const entry of fs.readdirSync(plugins, { withFileTypes: true })) {
        if (entry.isFile() && SOURCE_FILE_PATTERN.test(entry.name))
          files.push(path.join(plugins, entry.name));
      }
    }
  }
  for (const sourceRoot of sourceRoots) {
    const absoluteRoot = path.join(directory, sourceRoot);
    if (fs.existsSync(absoluteRoot)) visit(absoluteRoot);
  }
  return files.sort((left, right) => left.localeCompare(right));
}

export function findRuntimeDependencyCycles(graph) {
  const visiting = new Set();
  const visited = new Set();
  const cycles = [];

  const visit = (packageName, stack) => {
    if (visiting.has(packageName)) {
      const start = stack.indexOf(packageName);
      cycles.push([...stack.slice(start), packageName]);
      return;
    }
    if (visited.has(packageName)) return;
    visiting.add(packageName);
    stack.push(packageName);
    for (const dependency of graph.get(packageName) ?? []) {
      visit(dependency, stack);
    }
    stack.pop();
    visiting.delete(packageName);
    visited.add(packageName);
  };

  for (const packageName of [...graph.keys()].sort()) {
    visit(packageName, []);
  }
  return cycles;
}

export function auditWorkspaceBoundaries(root, files) {
  const included = (file) => !files || files.has(toPosixPath(path.relative(root, file)));
  const packages = discoverWorkspacePackages(root, files);
  const byName = new Map(packages.map((entry) => [entry.manifest.name, entry]));
  const violations = [];
  const runtimeGraph = new Map();
  let sourceFileCount = 0;
  let runtimeEdgeCount = 0;

  for (const entry of packages) {
    const { manifest, directory, manifestPath } = entry;
    const relativeManifest = toPosixPath(path.relative(root, manifestPath));
    const relativePackageDirectory = toPosixPath(path.relative(root, directory));
    const isTestWorkspace =
      relativePackageDirectory === "tests" || relativePackageDirectory.startsWith("tests/");
    if (byName.get(manifest.name) !== entry) {
      collectViolation(violations, {
        code: "DUPLICATE_WORKSPACE_PACKAGE",
        packageName: manifest.name,
        file: relativeManifest,
        message: "workspace package name must be unique",
      });
    }

    const productionDependencies = new Set(Object.keys(manifest.dependencies ?? {}));
    const developmentDependencies = new Set(Object.keys(manifest.devDependencies ?? {}));
    const peerDependencies = new Set(Object.keys(manifest.peerDependencies ?? {}));
    const optionalDependencies = new Set(Object.keys(manifest.optionalDependencies ?? {}));
    const allDeclared = new Set([
      ...productionDependencies,
      ...developmentDependencies,
      ...peerDependencies,
      ...optionalDependencies,
    ]);
    const usedByProductionSource = new Set();
    const moduleReferences = [];
    const sourceFiles = collectSourceFiles(directory, root).filter(included);
    sourceFileCount += sourceFiles.length;

    collectReferences({
      sourceFiles,
      directory,
      root,
      violations,
      manifest,
      isTestWorkspace,
      usedByProductionSource,
      moduleReferences,
    });

    checkImports({
      moduleReferences,
      manifest,
      allDeclared,
      productionDependencies,
      peerDependencies,
      optionalDependencies,
      developmentDependencies,
      violations,
      byName,
    });

    const workspaceDependencies = [...productionDependencies]
      .filter((dependency) => dependency.startsWith("@mamep2026/"))
      .sort();
    runtimeGraph.set(manifest.name, workspaceDependencies);
    runtimeEdgeCount += workspaceDependencies.length;

    checkDeclarations({
      allDeclared,
      manifest,
      byName,
      violations,
      relativeManifest,
      productionDependencies,
      usedByProductionSource,
      isTestWorkspace,
    });

    checkPlatforms({ sourceFiles, directory, root, isTestWorkspace, manifest, violations });
  }

  for (const cycle of findRuntimeDependencyCycles(runtimeGraph)) {
    collectViolation(violations, {
      code: "RUNTIME_DEPENDENCY_CYCLE",
      packageName: cycle[0],
      file: "package.json",
      specifier: cycle.join(" -> "),
      message: `runtime workspace dependency cycle: ${cycle.join(" -> ")}`,
    });
  }

  return {
    violations,
    summary: {
      packageCount: packages.length,
      sourceFileCount,
      runtimeEdgeCount,
    },
  };
}

export function formatAuditResult(result) {
  if (result.violations.length === 0) {
    return `[boundary-audit] ${result.summary.packageCount} packages, ${result.summary.sourceFileCount} source files, ${result.summary.runtimeEdgeCount} runtime workspace edges: OK`;
  }
  const lines = [`[boundary-audit] ${result.violations.length} violation(s)`];
  for (const violation of result.violations) {
    const subject = violation.specifier === undefined ? "" : ` (${violation.specifier})`;
    lines.push(
      `${violation.code} ${violation.packageName} ${violation.file}${subject}: ${violation.message}`,
    );
  }
  return lines.join("\n");
}

const scriptPath = fileURLToPath(import.meta.url);

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === scriptPath) {
  const root = path.resolve(path.dirname(scriptPath), "../..");
  const result = auditWorkspaceBoundaries(root);
  console.log(formatAuditResult(result));
  process.exitCode = result.violations.length === 0 ? 0 : 1;
}
