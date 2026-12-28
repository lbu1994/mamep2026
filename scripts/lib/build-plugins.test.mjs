import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { before, describe, it } from "node:test";
import { buildPlugins, discoverPluginBuilds } from "./build-plugins.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
// Private build scripts own their output format and API version. Validate package contracts for tracked plugins.
const tracked = new Set(
  execFileSync("git", ["ls-files", "--", "plugins"], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .split(/\r?\n/)
    .filter((file) => file.endsWith("/package.json"))
    .map((file) => path.posix.dirname(file)),
);
const relativeDirectory = (directory) =>
  path.relative(ROOT, directory).split(path.sep).join("/");
const builds = discoverPluginBuilds(ROOT).filter(
  ({ kind, directory }) =>
    kind !== "skip" && tracked.has(relativeDirectory(directory)),
);
describe("plugin distribution build", () => {
  let output;

  before(() => {
    // Run the real entry point outside the repository to check path resolution.
    output = execFileSync(
      process.execPath,
      [path.join(ROOT, "scripts/build/build-plugins.mjs")],
      {
        cwd: tmpdir(),
        encoding: "utf8",
        timeout: 60_000,
      },
    );
  });

  for (const build of builds) {
    const directory = relativeDirectory(build.directory);
    it(`writes its distribution into ${directory}/release with its package contract intact`, () => {
      const release = path.join(build.directory, "release");
      const packages = readdirSync(release)
        .filter((file) => file.endsWith(".json"))
        .map((file) => ({
          file,
          distribution: JSON.parse(
            readFileSync(path.join(release, file), "utf8"),
          ),
        }))
        .filter(({ distribution }) => distribution.format === "mamep-plugin");
      assert.ok(packages.length > 0);
      for (const { file, distribution } of packages) {
        const id = distribution.manifest.id;
        const executable = distribution.resources !== undefined;
        if (build.kind !== "custom") {
          const deviceOnly =
            build.kind === "manifest" &&
            Array.isArray(distribution.manifest.contributes?.deviceDescriptions);
          assert.equal(
            executable,
            build.kind === "executable" || deviceOnly,
          );
          assert.equal(
            file,
            build.kind === "executable" ? `${id}.json` : "manifest.json",
          );
          assert.ok(
            output.includes(path.relative(ROOT, path.join(release, file))),
          );
        }
        assert.equal(distribution.format, "mamep-plugin");
        assert.equal(distribution.schemaVersion, 0);
        assert.equal(distribution.manifest.id, id);
        assert.equal(distribution.manifest.apiVersion, "0.0");
        if (executable) {
          assert.ok(Array.isArray(distribution.resources));
          assert.ok(distribution.resources.length > 0);
          assert.equal(Object.hasOwn(distribution, "entrySource"), false);
          assert.deepEqual(distribution.integrity, {
            algorithm: "SHA-256",
            encoding: "utf-8",
            digest: createHash("sha256")
              .update(canonicalContent(distribution), "utf8")
              .digest("hex"),
          });
        } else {
          assert.equal(Object.hasOwn(distribution, "entrySource"), false);
          assert.equal(Object.hasOwn(distribution, "integrity"), false);
        }
        if (build.kind === "manifest") {
          assert.deepEqual(
            distribution.manifest,
            JSON.parse(
              readFileSync(
                path.join(build.directory, "manifest.json"),
                "utf8",
              ),
            ),
          );
        }
      }
    });
  }
});

/** Create disposable generic plugin sources outside the repository. */
function fixture(context) {
  const root = mkdtempSync(path.join(tmpdir(), "mamep plugin build "));
  context.after(() => {
    assert.equal(path.dirname(root), path.resolve(tmpdir()));
    rmSync(root, { recursive: true, force: true });
  });
  mkdirSync(path.join(root, "plugins"));
  const put = (relative, text) => {
    const target = path.join(root, "plugins", relative);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text, "utf8");
  };
  return { root, put };
}

describe("dynamic plugin discovery", () => {
  it("builds newly added folders and takes the executable ID from its manifest", async (context) => {
    const { root, put } = fixture(context);
    put("first/manifest.json", JSON.stringify({ id: "first-theme", apiVersion: "0.0" }));
    await buildPlugins(root);
    put("new local plugin/.gitignore", "*\n");
    put(
      "new local plugin/src/plugin.ts",
      'export const manifest = {id: "different-plugin-id", apiVersion: "0.0", description: "UTF-8: α"}; export function activate() {}',
    );
    await buildPlugins(root);
    const distribution = JSON.parse(
      readFileSync(
        path.join(
          root,
          "plugins/new local plugin/release/different-plugin-id.json",
        ),
        "utf8",
      ),
    );
    assert.equal(distribution.manifest.id, "different-plugin-id");
    assert.equal(distribution.format, "mamep-plugin");
    assert.equal(
      distribution.integrity.digest,
      createHash("sha256")
        .update(canonicalContent(distribution), "utf8")
        .digest("hex"),
    );
  });

  it("builds grouped plugins and writes one bundle per group", async (context) => {
    const { root, put } = fixture(context);
    put("solo/manifest.json", JSON.stringify({ id: "solo", apiVersion: "0.0" }));
    put(
      "group-a/one/manifest.json",
      JSON.stringify({ id: "one", apiVersion: "0.0" }),
    );
    put(
      "group-a/two/src/plugin.ts",
      'export const manifest = {id: "two", apiVersion: "0.0"}; export function activate() {}',
    );
    assert.deepEqual(
      discoverPluginBuilds(root)
        .filter((build) => build.group === "group-a")
        .map((build) => path.basename(build.directory)),
      ["one", "two"],
    );
    await buildPlugins(root);
    const bundle = JSON.parse(
      readFileSync(
        path.join(root, "plugins/group-a/release/group-a-plugins.json"),
        "utf8",
      ),
    );
    assert.equal(bundle.format, "mamep-plugin-bundle");
    assert.equal(bundle.schemaVersion, 0);
    assert.deepEqual(
      bundle.plugins.map((distribution) => distribution.manifest.id),
      ["one", "two"],
    );
    assert.equal(
      existsSync(path.join(root, "plugins/solo/release/manifest.json")),
      true,
    );
    assert.equal(
      existsSync(path.join(root, "plugins/group-a/one/release/manifest.json")),
      true,
    );
  });

  it("prefers custom builds, preserves manifest-only outputs and skips unrelated folders", async (context) => {
    const { root, put } = fixture(context);
    put(
      "custom plugin/src/build.mjs",
      'import {mkdirSync, writeFileSync} from "node:fs"; mkdirSync("release", {recursive:true}); writeFileSync("release/custom.txt", process.cwd());',
    );
    put("custom plugin/manifest.json", "invalid JSON");
    put("custom plugin/src/plugin.ts", "invalid TypeScript");
    put("declarative/manifest.json", JSON.stringify({ id: "theme", apiVersion: "0.0" }));
    put("declarative/src/plugin.ts", "invalid TypeScript");
    put("unrelated/README.md", "No plugin entry.");
    put("node_modules/manifest.json", "Must not be built.");
    assert.deepEqual(
      discoverPluginBuilds(root).map(({ kind }) => kind),
      ["custom", "manifest", "skip"],
    );
    await buildPlugins(root);
    const customDirectory = path.join(root, "plugins/custom plugin");
    assert.equal(
      readFileSync(path.join(customDirectory, "release/custom.txt"), "utf8"),
      customDirectory,
    );
    put(".gitignore", "renamed-local/\n");
    const renamed = path.join(root, "plugins/renamed-local");
    renameSync(customDirectory, renamed);
    await buildPlugins(root);
    assert.equal(readFileSync(path.join(renamed, "release/custom.txt"), "utf8"), renamed);
    const manifest = JSON.parse(
      readFileSync(
        path.join(root, "plugins/declarative/release/manifest.json"),
        "utf8",
      ),
    );
    assert.deepEqual(manifest, {
      format: "mamep-plugin",
      schemaVersion: 0,
      manifest: { id: "theme", apiVersion: "0.0" },
    });
    assert.equal(
      existsSync(path.join(root, "plugins/unrelated/release")),
      false,
    );
  });

  it("does not discover a group's generated release directory as a plugin", (context) => {
    const { root, put } = fixture(context);
    put("group/release/manifest.json", JSON.stringify({ id: "stale", apiVersion: "0.0" }));
    put("group/actual/manifest.json", JSON.stringify({ id: "actual", apiVersion: "0.0" }));
    assert.deepEqual(
      discoverPluginBuilds(root).map(({ directory, kind }) => ({
        directory: path.basename(directory),
        kind,
      })),
      [{ directory: "actual", kind: "manifest" }],
    );
  });

  it("propagates custom build failures and stops before later plugins", async (context) => {
    const { root, put } = fixture(context);
    put("a-failure/src/build.mjs", "process.exit(7);");
    put("z-later/manifest.json", JSON.stringify({ id: "later", apiVersion: "0.0" }));
    await assert.rejects(buildPlugins(root), (error) => error.status === 7);
    assert.equal(existsSync(path.join(root, "plugins/z-later/release")), false);
  });

  it("rejects IDs that escape the output directory and retains the previous artifact", async (context) => {
    const { root, put } = fixture(context);
    put(
      "bad/src/plugin.ts",
      'export const manifest = {id: "../escape"}; export function activate() {}',
    );
    put("bad/release/previous.json", "previous output");
    await assert.rejects(buildPlugins(root), /invalid manifest ID/);
    assert.equal(
      readFileSync(
        path.join(root, "plugins/bad/release/previous.json"),
        "utf8",
      ),
      "previous output",
    );
    assert.equal(existsSync(path.join(root, "plugins/bad/escape.json")), false);
  });
});

function canonicalContent({ manifest, resources }) {
  return JSON.stringify({ manifest, resources }, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
}
