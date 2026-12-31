import { it, expect, vi } from "vitest";
import { handleSimulation, simulationRequest } from "./simulation";
it("limits normal and simulation windows to their own operations", async () => {
  const store = {
    open: vi.fn(),
    get: vi.fn(),
    put: vi.fn(),
    remove: vi.fn(),
    plugins: vi.fn(),
  };
  const base = { channel: "simulation", version: 1, id: "1" };
  expect(
    (await handleSimulation({ ...base, op: "open" }, false, store)).ok,
  ).toBe(true);
  expect(
    (await handleSimulation({ ...base, op: "open" }, true, store)).ok,
  ).toBe(false);
  expect(
    (
      await handleSimulation(
        { ...base, op: "remove", key: "workspace" },
        false,
        store,
      )
    ).ok,
  ).toBe(false);
  expect(store.remove).not.toHaveBeenCalled();
  expect(
    simulationRequest.safeParse({
      ...base,
      op: "put",
      key: "incoming",
      value: "{}",
    }).success,
  ).toBe(false);
  expect(
    (
      await handleSimulation(
        { ...base, op: "put", key: "workspace", value: "{}" },
        false,
        store,
      )
    ).ok,
  ).toBe(false);
  expect(store.put).not.toHaveBeenCalled();
  expect(
    simulationRequest.safeParse({ ...base, op: "get", key: "../workspace" })
      .success,
  ).toBe(false);
  expect(
    simulationRequest.safeParse({ ...base, op: "open", version: 2 }).success,
  ).toBe(false);
  expect(
    (
      await handleSimulation(
        { ...base, op: "put", key: "device", value: "{}" },
        true,
        store,
      )
    ).ok,
  ).toBe(true);
  expect(store.put).toHaveBeenCalledWith("device", "{}");
});
