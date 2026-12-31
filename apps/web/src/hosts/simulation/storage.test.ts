import { it, expect } from "vitest";
import { initialDevice } from "@mamep2026/simulation";
import { readAppearance, readDevice } from "./storage";

it("accepts only valid versioned appearance preferences", () => {
  const preferences = { language: "zh-CN", theme: "dark", themePrimary: null };
  expect(readAppearance({ version: 1, preferences })).toMatchObject(
    preferences,
  );
  expect(readAppearance({ version: 2, preferences })).toBeUndefined();
  expect(
    readAppearance({ version: 1, preferences: { language: -1 } }),
  ).toBeUndefined();
});

it("recovers device data exclusively from its own backup", async () => {
  const saved = initialDevice();
  const db = {
    get: async (key: string) =>
      key === "device-backup" ? saved : { broken: true },
    put: async () => {},
    delete: async () => {},
  };
  expect(await readDevice(db)).toEqual(saved);
  await expect(
    readDevice({ ...db, get: async () => ({ broken: true }) }),
  ).rejects.toThrow("Cannot recover");
});
