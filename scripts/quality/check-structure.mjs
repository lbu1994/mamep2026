import fs from "node:fs";
import path from "node:path";
import {
  auditWorkspaceBoundaries,
  discoverWorkspacePackages,
} from "../lib/workspace-boundary-audit.mjs";
import { discoverPluginBuilds } from "../lib/build-plugins.mjs";
import { checkPaths, dependencies, repositoryFiles, unused } from "../lib/structure-analysis.mjs";

import { measureSizes, auditSizes } from "../lib/size-audit.mjs";

const root = path.resolve(import.meta.dirname, "../..");
process.chdir(root);
const mode = process.argv[2] ?? "all";
if (!["all", "unused", "dependencies", "report"].includes(mode))
  throw new Error("Unknown analysis mode.");
const files = repositoryFiles();
const sources = [...files].filter((f) => /\.[cm]?[jt]sx?$/.test(f));
const findings = [];
const baseline = new Set(JSON.parse(fs.readFileSync("tooling/architecture/baseline.json", "utf8")));
const report = { files: files.size, sources: sources.length };
const output = "test-reports/structure";
const full = mode === "all" || mode === "report";
if (full) {
  const sizes = measureSizes(files);
  const sizeBaseline = JSON.parse(
    fs.readFileSync("tooling/architecture/size-baseline.json", "utf8"),
  );
  const result = auditSizes(sizes, sizeBaseline);
  report.sizes = { ...result, files: sizes.sort((a, b) => b.lines - a.lines) };
  findings.push(...result.excess);
  if (result.reduced.length) console.warn("Tighten the size baseline:", result.reduced);
  console.log(
    `[size] ${Object.keys(result.current).length} over-limit entries, ${result.excess.length} regressions, ${result.warnings.length} test function warnings`,
  );
  const audit = auditWorkspaceBoundaries(root, files);
  report.boundaries = audit.summary;
  findings.push(...audit.violations.map((v) => [v.code, v.file, v.specifier].join(" | ")));
  findings.push(
    ...checkPaths(files, discoverWorkspacePackages(root, files), discoverPluginBuilds(root)),
  );
  if (audit.summary.sourceFileCount !== sources.length)
    findings.push("uncovered-source | " + (sources.length - audit.summary.sourceFileCount));
}
if (mode !== "unused") {
  const { edges, violations, ...groups } = await dependencies(sources);
  findings.push(...violations);
  Object.assign(report, groups, { edgeCount: edges.length });
  if (mode === "report") {
    fs.mkdirSync(output, { recursive: true });
    const graph = edges.map(([from, to, type]) => `  "${from}" -> "${to}" [label="${type}"];`);
    fs.writeFileSync(
      output + "/dependencies.dot",
      ["digraph dependencies {", ...graph, "}", ""].join("\n"),
    );
  }
}
if (mode !== "dependencies") findings.push(...unused(files));
report.existing = findings.filter((f) => baseline.has(f)).sort();
report.new = findings.filter((f) => !baseline.has(f)).sort();
if (full) {
  const counts = new Map();
  const tests = { unit: 0, integration: 0, e2e: 0 };
  const lines = [];
  for (const file of sources) {
    const dir = path.posix.dirname(file);
    counts.set(dir, (counts.get(dir) ?? 0) + 1);
    if (/\.spec\./.test(file)) tests.e2e++;
    else if (/\.test\./.test(file))
      tests[file.includes("/tests/integration/") ? "integration" : "unit"]++;
    else lines.push([file, fs.readFileSync(file, "utf8").trimEnd().split("\n").length]);
  }
  report.tests = tests;
  report.largestFiles = lines.sort((a, b) => b[1] - a[1]).slice(0, 10);
  report.depth = Math.max(...sources.map((f) => f.split("/").length - 1));
  report.directories = Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]));
  for (const [dir, count] of counts)
    if (count > 25) console.warn(`[density] ${dir}: ${count} JS/TS files`);
  report.resolved = [...baseline].filter((f) => !findings.includes(f));
  if (report.resolved.length)
    console.warn("Remove resolved findings from the baseline:", report.resolved);
}
if (mode === "report") {
  fs.writeFileSync(output + "/summary.json", JSON.stringify(report, null, 2) + "\n");
  fs.writeFileSync(
    output + "/summary.md",
    [
      "# 目录结构报告",
      "",
      `共 ${report.files} 个文件，其中 JS/TS 文件 ${sources.length} 个。工作区共有 ${report.boundaries.packageCount} 个包、${report.boundaries.runtimeEdgeCount} 条生产依赖。`,
      `静态运行时循环 ${report.staticCycles.length} 组，含动态引用 ${report.runtimeCycles.length} 组，含类型引用 ${report.allCycles.length} 组。`,
      `单测文件 ${report.tests.unit} 个，集成测试文件 ${report.tests.integration} 个，端到端测试文件 ${report.tests.e2e} 个。`,
      "",
      "## 直接包含 JS/TS 文件最多的目录",
      "",
      ...Object.entries(report.directories)
        .slice(0, 10)
        .map(([dir, count]) => `- ${dir}（${count}）`),
      "",
      "## 有效行数排名",
      "",
      ...report.sizes.files
        .slice(0, 20)
        .map((row) => `- ${row.file}（${row.lines} / ${row.limits.file} 行）`),
      "",
      "## 超限函数（不含测试）",
      "",
      ...report.sizes.files
        .filter((row) => !row.limits.test)
        .flatMap((row) => row.functions.map((fn) => ({ ...fn, file: row.file })))
        .sort((a, b) => b.lines - a.lines)
        .map((fn) => `- ${fn.file}#L${fn.line} ${fn.name}（${fn.lines} 行）`),
      "",
      `测试函数超限 ${report.sizes.warnings.length} 项，仅提示。详见 summary.json。`,
      "",
      "## 最大文件（物理行数）",
      "",
      ...report.largestFiles.map(([file, count]) => `- ${file}（${count} 行）`),
      "",
      "## 新增问题",
      "",
      ...report.new.map((f) => "- " + f),
      "",
      "## 存量问题",
      "",
      ...report.existing.map((f) => "- " + f),
      "",
    ].join("\n"),
  );
}
console.log(
  `[structure] ${sources.length} JS/TS files, ${report.existing.length} existing findings, ${report.new.length} new findings`,
);
for (const finding of report.new) console.error(finding);
if (report.new.length) process.exitCode = 1;
