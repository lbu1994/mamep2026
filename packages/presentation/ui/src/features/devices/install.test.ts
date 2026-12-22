// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  createEmptyWorkspace,
  createRegisterSheet,
  createEmptyRow,
  createMamepError,
  fail,
} from "@mamep2026/domain";
import { devicePackage, parseDevice } from "@mamep2026/plugin-api/devices";
import { applyDefinition, buildDeviceIndex } from "@mamep2026/register-table";
import { makeHost } from "../../test/make-app-host";
import { useAppStore } from "../../state/app-store";
import { prepareInstall } from "./install";
import { categoryTree, visibleTree } from "./tree";
function file(address: number) {
  return JSON.stringify({
    schemaVersion: 0,
    publisher: "demo",
    id: "meter",
    name: "Meter",
    version: "1.0.0",
    categories: [
      { id: "a", name: "A" },
      { id: "b", name: "B" },
    ],
    addressSpaces: {
      main: {
        tableTypes: ["holding-register", "input-register"],
        registers: [
          { id: "v", address, name: "Voltage", categories: ["a", "b"] },
        ],
      },
    },
  });
}
async function fixture() {
  const { host } = makeHost();
  const workspace = createEmptyWorkspace();
  const text = file(101);
  const { manifest } = await devicePackage(text, async () => "0".repeat(64));
  const resolver = useAppStore.getState().dataTypeResolver;
  workspace.sheets = ["holding-register", "input-register"].map((type) => {
    const sheet = createRegisterSheet(type, 1, type);
    const index = buildDeviceIndex(
      parseDevice(file(100)),
      manifest.id,
      sheet,
      "en-US",
    );
    const item = index.items[0];
    if (!item) throw Error();
    const row = applyDefinition(sheet, createEmptyRow(), item, index, resolver);
    return {
      ...sheet,
      device: index.binding,
      rows: [
        {
          ...row,
          comment: "user",
          cellText: "0001",
          registerValues: [{ value: 1 }],
        },
      ],
    };
  });
  useAppStore.setState({ ...useAppStore.getInitialState(), host, workspace });
  return { host, preview: prepareInstall(manifest, text), workspace };
}
afterEach(() => useAppStore.setState(useAppStore.getInitialState()));
describe("Device replacement", () => {
  it("keeps all tables untouched before confirmation and moves both on same-version replacement", async () => {
    const { preview, workspace, host } = await fixture();
    expect(useAppStore.getState().workspace).toBe(workspace);
    await preview.install(host, async () => ({ ok: true }));
    for (const sheet of useAppStore.getState().workspace.sheets)
      expect(sheet.rows[0]).toMatchObject({
        addressValue: { value: 101 },
        comment: "user",
        cellText: "",
        registerValues: null,
      });
    expect(host.writeRow).not.toHaveBeenCalled();
  });
  it.each(["workspace", "package"])(
    "restores both sheets when %s persistence fails",
    async (failure) => {
      const { preview, workspace, host } = await fixture();
      const run = vi.fn(async () => ({ ok: false }));
      if (failure === "workspace")
        vi.mocked(host.flush).mockResolvedValueOnce(
          fail(
            createMamepError({
              code: "PERSISTENCE_WRITE_FAILED",
              category: "persistence",
              userMessageKey: "errors.persistenceWriteFailed",
              technicalMessage: "disk full",
            }),
          ),
        );
      if (failure === "workspace") {
        await expect(preview.install(host, run)).rejects.toThrow("disk full");
        expect(run).not.toHaveBeenCalled();
      } else expect(await preview.install(host, run)).toEqual({ ok: false });
      expect(useAppStore.getState().workspace.sheets).toEqual(workspace.sheets);
    },
  );
  it("counts a register in multiple categories once", () => {
    const index = buildDeviceIndex(
      parseDevice(file(100)),
      "demo",
      { type: "input-register" },
      "en-US",
    );
    const tree = categoryTree(index, "");
    expect(tree.all).toHaveLength(1);
    const results = visibleTree(
      tree.root,
      new Set(index.search("volt")),
      new Set(),
    );
    expect(results.lines.filter((l) => l.item)).toHaveLength(2);
    expect(results.items).toHaveLength(1);
  });
});
