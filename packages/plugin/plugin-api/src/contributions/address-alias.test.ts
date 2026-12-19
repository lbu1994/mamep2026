import { describe, expect, it } from "vitest";
import { ok } from "@mamep2026/domain";
import { createAddressAliasRegistry } from "./address-alias";

const handlers = {
  format: (address: number) => ok(`#${address}`),
  parse: (text: string) => ok(Number(text.replace(/^#/, ""))),
};

describe("createAddressAliasRegistry", () => {
  it("registers, resolves and removes an alias", () => {
    const registry = createAddressAliasRegistry();
    expect(registry.register("demo:alias", handlers)).toEqual(ok(undefined));
    expect(registry.get("demo:alias")).toBe(handlers);
    expect(registry.list()).toEqual(["demo:alias"]);
    registry.remove("demo:alias");
    expect(registry.get("demo:alias")).toBeUndefined();
  });

  it("rejects duplicate and invalid registrations", () => {
    const registry = createAddressAliasRegistry();
    expect(registry.register("demo:alias", handlers)).toEqual(ok(undefined));
    expect(registry.register("demo:alias", handlers)).toMatchObject({
      ok: false,
      error: { code: "PLUGIN_ADDRESS_ALIAS_ALREADY_REGISTERED" },
    });
    expect(registry.register(" ", handlers)).toMatchObject({
      ok: false,
      error: { code: "PLUGIN_ADDRESS_ALIAS_INVALID" },
    });
  });
});
