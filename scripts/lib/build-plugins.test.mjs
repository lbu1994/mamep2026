import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { before, describe, it } from "node:test";
import { buildPlugins, discoverPluginBuilds } from "./build-plugins.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PLUGINS = [
  { directory: "crc-calculator", id: "crc-calculator", executable: true },
  {
    directory: "address-adjust",
    id: "builtin-address-adjust",
    executable: true,
  },
  {
    directory: "custom-function-code",
    id: "custom-function-code",
    executable: true,
  },
  {
    directory: "yaskawa-memobus-non-contiguous-rw",
    id: "yaskawa-memobus-non-contiguous-rw",
    executable: true,
  },
  { directory: "example-panel", id: "example-panel", executable: false },
  { directory: "example-theme", id: "example-theme", executable: false },
  {
    directory: "schneider-green-theme",
    id: "schneider-green-theme",
    executable: false,
  },
  {
    directory: "technopro-blue-theme",
    id: "technopro-blue-theme",
    executable: false,
  },
  {
    directory: "yaskawa-blue-theme",
    id: "yaskawa-blue-theme",
    executable: false,
  },
];

describe("plugin distribution build", () => {
  let output;

  before(() => {
    // Run the real entry point outside the repository to check path resolution.
    output = execFileSync(
      process.execPath,
      [path.join(ROOT, "scripts/build-plugins.mjs")],
      {
        cwd: tmpdir(),
        encoding: "utf8",
        timeout: 60_000,
      },
    );
  });

  for (const { directory, id, executable } of PLUGINS) {
    it(`writes ${id} into plugins/${directory}/release with its package contract intact`, () => {
      const release = path.join(ROOT, "plugins", directory, "release");
      const fileName = executable ? `${id}.json` : "manifest.json";
      assert.deepEqual(readdirSync(release), [fileName]);
      assert.ok(
        output.includes(path.relative(ROOT, path.join(release, fileName))),
      );

      const distribution = JSON.parse(
        readFileSync(path.join(release, fileName), "utf8"),
      );
      assert.equal(distribution.format, "mamep-plugin");
      assert.equal(distribution.schemaVersion, 0);
      assert.equal(distribution.manifest.id, id);
      assert.equal(distribution.manifest.apiVersion, "0.0");
      if (executable) {
        assert.equal(typeof distribution.entrySource, "string");
        assert.ok(distribution.entrySource.length > 0);
        assert.deepEqual(distribution.integrity, {
          algorithm: "SHA-256",
          encoding: "utf-8",
          digest: createHash("sha256")
            .update(distribution.entrySource, "utf8")
            .digest("hex"),
        });
      } else {
        assert.equal(Object.hasOwn(distribution, "entrySource"), false);
        assert.equal(Object.hasOwn(distribution, "integrity"), false);
        assert.deepEqual(
          distribution.manifest,
          JSON.parse(
            readFileSync(
              path.join(ROOT, "plugins", directory, "manifest.json"),
              "utf8",
            ),
          ),
        );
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
        .update(distribution.entrySource, "utf8")
        .digest("hex"),
    );
  });

  it("prefers custom builds, preserves manifest-only outputs and skips unrelated folders", async (context) => {
    const { root, put } = fixture(context);
    put(
      "custom plugin/src/build.mjs",
      'import {mkdirSync, writeFileSync} from "node:fs"; mkdirSync("release"); writeFileSync("release/custom.txt", process.cwd());',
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
