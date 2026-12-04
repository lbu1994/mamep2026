import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { before, describe, it } from "node:test";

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
    directory: "yaskawa-memobus-67h-010dh-010eh",
    id: "yaskawa-memobus-67h-010dh-010eh",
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
      assert.equal(distribution.schemaVersion, 1);
      assert.equal(distribution.manifest.id, id);
      assert.equal(distribution.manifest.apiVersion, "2.1");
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
