import type { AppHost } from "@mamep2026/ui";
import type { Workspace } from "@mamep2026/domain";

let simulationWindow: Window | null = null;
export async function openSimulation(
  platform: AppHost["platform"],
  preferences: Workspace["preferences"],
) {
  if (platform === "browser") {
    if (simulationWindow && !simulationWindow.closed) simulationWindow.focus();
    else {
      const url = new URL(location.pathname, location.origin);
      url.searchParams.set("simulation", "1");
      simulationWindow = window.open(url.href, "mamep-simulation");
      if (!simulationWindow) throw Error("Popup blocked");
    }
    return;
  }
  await (
    await import("../hosts/simulation/channel")
  ).launch(platform, preferences);
}
