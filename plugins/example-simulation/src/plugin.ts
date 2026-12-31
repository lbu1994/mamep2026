import {
  definePlugin,
  type SimulationGenerator,
} from "@mamep2026/plugin-api/sdk";
export const manifest = definePlugin({
  id: "example-simulation",
  name: "Simulation signals",
  version: "0.1.0",
  apiVersion: "0.0",
  platform: { web: true, node: false },
  description: "Generate temperature, voltage, current and digital signals.",
  permissions: [],
  requiredCapabilities: [],
  executionRequirements: { version: 0, requiredExecution: "isolated" },
  contributes: {
    simulationGenerators: [
      { id: "sensors", title: { "en-US": "Sensor bank", "zh-CN": "传感器组" } },
    ],
  },
});
export function activate() {
  /* The host calls generate only for configured ranges. */
}
export const generate: SimulationGenerator = (id, request) => {
  if (id !== "sensors") throw Error("Unknown generator");
  const { quantity, simulationTimeMs, tableType, startAddress, slaveAddress } =
    request;
  return Array.from({ length: quantity }, (_, index) => {
    const address = startAddress + index;
    const angle = (simulationTimeMs * Math.PI) / 5000 + slaveAddress + address;
    if (tableType === "coil" || tableType === "discrete-input")
      return Math.sin(angle) > 0 ? 1 : 0;
    const wave = Math.sin(angle);
    switch (address % 3) {
      case 0:
        return Math.round(50 + 30 * wave);
      case 1:
        return Math.round(220 + 5 * wave);
      default:
        return Math.round(30 + 20 * wave);
    }
  });
};
