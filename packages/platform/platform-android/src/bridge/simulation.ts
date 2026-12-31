import { registerPlugin } from "@capacitor/core";
export function openAndroidSimulation() {
  return registerPlugin<{ open(input: { version: 1 }): Promise<void> }>(
    "MamepSimulation",
  ).open({ version: 1 });
}
