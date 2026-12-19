import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPaths, cycles, dependencies } from "./structure-analysis.mjs";
import {
  findPlatformBoundaryViolation,
  discoverWorkspacePackages,
} from "./workspace-boundary-audit.mjs";

test("cycles reports each mutually dependent group once", () => {
  const graph = new Map([
    ["app", ["a", "b", "shared"]],
    ["a", ["b"]],
    ["b", ["a", "c"]],
    ["c", ["b"]],
    ["shared", []],
    ["self", ["self"]],
  ]);
  assert.deepEqual(cycles(graph), [["a", "b", "c"], ["self"]]);
});

test("reject misplaced packages, scripts and plugin integration tests", () => {
  const files = new Set([
    "packages/other/package.json",
    "plugins/x/src/lifecycle-integration.test.ts",
    "scripts/helper.mjs",
  ]);
  assert.deepEqual(
    checkPaths(files, [], []).map((v) => v.split(" | ")[0]),
    ["unregistered-package", "test-location", "root-location"],
  );
});

test("workspace discovery includes grouped plugins and respects file selection", () => {
  const files = new Set([
    "package.json",
    "plugins/memobus/memobus-rom-ram-enter/package.json",
  ]);
  assert.deepEqual(
    discoverWorkspacePackages(process.cwd(), files).map(
      (item) => item.manifest.name,
    ),
    ["mamep2026", "@mamep2026/memobus-rom-ram-enter"],
  );
});

test("the WinForm adapter cannot leak into shared UI", () => {
  assert.equal(
    findPlatformBoundaryViolation({
      packageName: "@mamep2026/ui",
      relativePath: "src/host/host.ts",
      specifier: "@mamep2026/platform-winform",
    })?.code,
    "PLATFORM_BOUNDARY_VIOLATION",
  );
});

test("a type query cannot turn a lazy import into a static cycle", async () => {
  const ui = "packages/presentation/ui/src/";
  const files = [
    ui + "features/workspace/WorkspaceImportModal.tsx",
    ui + "features/workspace/workspace-transfer.ts",
    ui + "shared/overlay/overlay-modules.ts",
  ];
  const graph = await dependencies(files);
  assert.deepEqual(graph.staticCycles, []);
  assert.ok(
    graph.edges.some(
      ([source, target, type]) =>
        source === files[2] && target === files[0] && type === "dynamic",
    ),
  );
});
