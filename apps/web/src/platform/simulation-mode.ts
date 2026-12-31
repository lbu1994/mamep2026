export function isSimulationPage() {
  return (
    typeof document !== "undefined" &&
    (document.documentElement.dataset.simulation === "1" ||
      new URLSearchParams(location.search).get("simulation") === "1")
  );
}
