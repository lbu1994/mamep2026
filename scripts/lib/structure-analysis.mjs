import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { cruise } from "dependency-cruiser";
import {
  options,
  resolveOptions,
} from "../../tooling/architecture/dependencies.mjs";

export function repositoryFiles() {
  const output = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { encoding: "utf8" },
  );
  return new Set(
    output
      .split("\0")
      .filter((file) => file && fs.existsSync(file))
      .sort(),
  );
}

// Each strongly connected component represents one group of mutually dependent files.
export function cycles(graph) {
  const index = new Map(),
    low = new Map(),
    active = new Set(),
    stack = [],
    groups = [];
  function visit(file) {
    index.set(file, index.size);
    low.set(file, index.get(file));
    stack.push(file);
    active.add(file);
    for (const target of graph.get(file)) {
      if (!graph.has(target)) continue;
      if (!index.has(target)) {
        visit(target);
        low.set(file, Math.min(low.get(file), low.get(target)));
      } else if (active.has(target)) {
        low.set(file, Math.min(low.get(file), index.get(target)));
      }
    }
    if (low.get(file) !== index.get(file)) return;
    const group = [];
    let item;
    do {
      item = stack.pop();
      active.delete(item);
      group.push(item);
    } while (item !== file);
    if (group.length > 1 || graph.get(file).includes(file))
      groups.push(group.sort());
  }
  for (const file of graph.keys()) if (!index.has(file)) visit(file);
  return groups.sort();
}

export async function dependencies(sources) {
  // Type queries and lazy imports can reference the same file. Analyze emitted JS
  // separately so typeof import(...) cannot turn a lazy edge into a static one.
  const selected = new Set(sources);
  async function analyze(includeTypes) {
    const { output } = await cruise(
      sources,
      { ...options, tsPreCompilationDeps: includeTypes },
      resolveOptions,
    );
    const { modules, summary } = JSON.parse(output);
    const graph = modules
      .filter((m) => selected.has(m.source))
      .map((m) => [
        m.source,
        m.dependencies.filter((d) => selected.has(d.resolved)),
      ]);
    if (graph.length !== sources.length)
      throw new Error(
        `Analyzed ${graph.length} of ${sources.length} source files.`,
      );
    const violations = summary.violations.map(({ rule, from, to }) =>
      [rule.name, from, to].join(" | "),
    );
    return { graph, violations };
  }
  const runtime = await analyze(false);
  const all = await analyze(true);
  const violations = [...new Set([...runtime.violations, ...all.violations])];
  const groups = (graph, staticOnly = false) =>
    cycles(
      new Map(
        graph.map(([file, deps]) => [
          file,
          deps.filter((d) => !staticOnly || !d.dynamic).map((d) => d.resolved),
        ]),
      ),
    );
  const staticCycles = groups(runtime.graph, true);
  const runtimeCycles = groups(runtime.graph);
  const allCycles = groups(all.graph);
  for (const group of staticCycles)
    violations.push("static-cycle | " + group.join(" | "));
  const edges = new Map();
  for (const [source, deps] of all.graph)
    for (const d of deps)
      edges.set(source + "|" + d.resolved, [source, d.resolved, "type"]);
  for (const [source, deps] of runtime.graph)
    for (const d of deps)
      edges.set(source + "|" + d.resolved, [
        source,
        d.resolved,
        d.dynamic ? "dynamic" : "static",
      ]);
  return {
    violations,
    staticCycles,
    runtimeCycles,
    allCycles,
    edges: [...edges.values()],
  };
}

export function unused(files) {
  // Knip reports findings as data. A nonzero exit still signals a failed analysis.
  const output = execFileSync(
    process.execPath,
    [
      "node_modules/knip/bin/knip.js",
      "--config",
      "tooling/architecture/knip.json",
      "--reporter",
      "json",
      "--no-exit-code",
    ],
    {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  const result = [];
  for (const { file, ...groups } of JSON.parse(output).issues) {
    const source = file.replaceAll("\\", "/");
    if (!files.has(source)) continue;
    for (const kind of [
      "files",
      "exports",
      "types",
      "dependencies",
      "devDependencies",
      "unlisted",
      "unresolved",
      "binaries",
    ]) {
      for (const issue of groups[kind] ?? [])
        result.push([kind, source, issue.name].join(" | "));
    }
  }
  return [...new Set(result)].sort();
}

export function checkPaths(files, packages, builds) {
  const errors = [];
  const roots = new Set(
    packages.map((p) =>
      path.relative(process.cwd(), p.directory).replaceAll("\\", "/"),
    ),
  );
  const pluginBuilds = new Set(
    builds
      .filter(
        (b) =>
          b.kind !== "skip" &&
          files.has(
            path.relative(process.cwd(), b.source).replaceAll("\\", "/"),
          ),
      )
      .map((b) =>
        path.relative(process.cwd(), b.directory).replaceAll("\\", "/"),
      ),
  );
  for (const dir of pluginBuilds)
    if (!roots.has(dir)) errors.push("plugin-outside-workspace | " + dir);
  for (const dir of roots) {
    if (dir.startsWith("plugins/") && !pluginBuilds.has(dir))
      errors.push("plugin-without-build | " + dir);
    if (
      dir.startsWith("packages/") &&
      !/^packages\/(domain|application|platform|plugin|presentation|testing)\/[^/]+$/.test(
        dir,
      )
    )
      errors.push("package-location | " + dir);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(dir, "package.json"), "utf8"),
    );
    if (dir.startsWith("plugins/") && !manifest.scripts?.test)
      errors.push("plugin-without-tests | " + dir);
    if (
      !dir &&
      !manifest.scripts?.["test:plugins"]?.includes(
        '--filter "./plugins/*" --filter "./plugins/*/*"',
      )
    )
      errors.push("plugin-test-discovery | package.json");
    for (const entry of Object.values(manifest.exports ?? {})) {
      if (typeof entry === "string" && !files.has(path.posix.join(dir, entry)))
        errors.push("missing-export | " + dir + " | " + entry);
    }
    for (const command of Object.values(manifest.scripts ?? {})) {
      for (const [, entry] of command.matchAll(/\bnode\s+([.\w/-]+\.mjs)\b/g)) {
        if (!files.has(path.posix.join(dir, entry)))
          errors.push("missing-script | " + dir + " | " + entry);
      }
    }
  }
  for (const file of files) {
    if (
      /^(packages|plugins)\/.+\/package\.json$/.test(file) &&
      !roots.has(path.posix.dirname(file))
    )
      errors.push("unregistered-package | " + file);
    if (
      /^packages\/[^/]+\/[^/]+\/src\/(?:.*\/)?[^/]*integration\.test\.tsx?$|^plugins\/.+\/src\/.+(?:integration\.test|\.spec)\.tsx?$/.test(
        file,
      )
    )
      errors.push("test-location | " + file);
    if (
      /^plugins\/.+\/src\/build\.mjs$/.test(file) &&
      !pluginBuilds.has(path.posix.dirname(path.posix.dirname(file)))
    )
      errors.push("unreachable-build | " + file);
    if (
      /^scripts\/(?!build\/|dev\/|lib\/|package\/|quality\/|test\/)|^build\//.test(
        file,
      )
    )
      errors.push("root-location | " + file);
    if (/^plugins\/.+\/tests\/e2e\/.+\.spec\.ts$/.test(file)) {
      const [plugin, suite] = file.split("/tests/e2e/");
      if (!pluginBuilds.has(plugin) || !suite.includes("/"))
        errors.push("plugin-e2e-location | " + file);
    }
    if (
      /^packages\/presentation\/ui\/src\/components\/|^apps\/web\/src\/host-factories\//.test(
        file,
      )
    )
      errors.push("legacy-location | " + file);
    if (/^tests\/e2e-web\/tests\/[^/]+\.spec\.ts$/.test(file))
      errors.push("missing-feature | " + file);
  }
  return errors;
}
