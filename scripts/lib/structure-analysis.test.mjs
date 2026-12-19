import assert from "node:assert/strict";
import { measureFile, auditSizes } from "./size-audit.mjs";
import { test } from "node:test";
import { checkPaths, cycles, dependencies } from "./structure-analysis.mjs";
import {
  findPlatformBoundaryViolation,
  discoverWorkspacePackages,
  isRuntimeSource,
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
  const files = new Set(["package.json", "plugins/memobus/memobus-rom-ram-enter/package.json"]);
  assert.deepEqual(
    discoverWorkspacePackages(process.cwd(), files).map((item) => item.manifest.name),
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
      ([source, target, type]) => source === files[2] && target === files[0] && type === "dynamic",
    ),
  );
});

test("line limits ignore comments and empty lines in source and CSS", () => {
  const block = "let value = 0; // code\n" + "value++;\n".repeat(499);
  const row = measureFile("src/a.ts", block + "/* only */\n \n");
  assert.equal(row.lines, 500);
  assert.deepEqual(auditSizes([row], {}).excess, []);
  const larger = measureFile("src/a.ts", block + "value++;");
  assert.equal(auditSizes([larger], {}).excess.length, 1);
  assert.equal(measureFile("a.css", '/* text\n*/\n.a { content: \"/* */\"; }').lines, 1);
});

test("match callback sizes by owner across edits and reject new paths and growth", () => {
  const callback = (n) => "const work = () => {\n" + "run();\n".repeat(n) + "};";
  const row = measureFile("a.ts", callback(100));
  const baseline = auditSizes([row], {}).current;
  assert.equal(auditSizes([measureFile("a.ts", "\n" + callback(100))], baseline).excess.length, 0);
  assert.equal(auditSizes([measureFile("a.ts", callback(101))], baseline).excess.length, 1);
  assert.equal(auditSizes([measureFile("a.ts", callback(99))], baseline).reduced.length, 1);
  assert.equal(auditSizes([measureFile("b.ts", callback(100))], baseline).excess.length, 1);
  const tests = auditSizes([measureFile("a.test.ts", callback(180))], {});
  assert.equal(tests.warnings.length, 1);
  assert.equal(tests.excess.length, 0);
});

test("test helpers use the same file and import limits as tests", () => {
  const file = "src/table.test-utils.tsx";
  assert.equal(isRuntimeSource(file), false);
  assert.equal(isRuntimeSource("src/table.tsx"), true);
  const row = measureFile(file, "run();\n".repeat(800));
  assert.equal(row.limits.file, 800);
  assert.deepEqual(auditSizes([row], {}).excess, []);
  assert.equal(auditSizes([{ ...row, lines: 801 }], {}).excess.length, 1);
});

test("React hooks and views allow 150 lines, ordinary methods allow 100", () => {
  const source = "class Table {\n  read() {\n" + "run();\n".repeat(148) + "  }\n}";
  for (const path of ["useTable.ts", "src/useTable.ts", "src/use-table.ts", "src/Table.tsx"])
    assert.equal(measureFile(path, source).functions.length, 0);
  assert.deepEqual(measureFile("src/store.ts", source).functions, [
    { name: "Table.read", line: 2, lines: 150 },
  ]);
  assert.equal(
    measureFile("src/Table.tsx", source.replace("read() {", "read() {\nrun();")).functions.length,
    1,
  );
});
