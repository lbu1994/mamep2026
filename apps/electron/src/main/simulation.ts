import { app, BrowserWindow, ipcMain } from "electron";
import { handleSimulation } from "@mamep2026/platform-api";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

let simulationWindow: BrowserWindow | null = null;
export function notifySimulation() {
  simulationWindow?.webContents.send("mamep:simulation:changed", {
    version: 1,
    type: "changed",
  });
}
export function installSimulation(
  main: () => BrowserWindow | null,
  index: string,
  preload: string,
  plugins: () => Promise<unknown>,
) {
  let child: BrowserWindow | null = null;
  const directory = path.join(app.getPath("userData"), "simulation");
  const file = (key: string) => path.join(directory, key + ".json");
  async function open() {
    if (child) {
      notifySimulation();
      if (child.isMinimized()) child.restore();
      child.focus();
      return;
    }
    const win = new BrowserWindow({
      width: 1220,
      height: 800,
      title: "Mamep2026 · Simulation",
      webPreferences: {
        preload,
        additionalArguments: ["--mamep-simulation"],
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        partition: "persist:mamep-simulation",
      },
    });
    child = win;
    simulationWindow = win;
    win.setMenu(null);
    win.webContents.session.setPermissionRequestHandler(
      (_contents, _permission, callback) => callback(false),
    );
    win.webContents.session.setPermissionCheckHandler(() => false);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.on("closed", () => {
      simulationWindow = null;
      child = null;
    });
    try {
      if (process.env.VITE_DEV_SERVER_URL) {
        const url = new URL(process.env.VITE_DEV_SERVER_URL);
        url.searchParams.set("simulation", "1");
        await win.loadURL(url.href);
      } else await win.loadFile(index, { query: { simulation: "1" } });
    } catch (error) {
      win.destroy();
      throw error;
    }
  }
  ipcMain.handle("mamep:simulation", (event, request: unknown) => {
    const simulation = event.sender === child?.webContents;
    if (
      (!simulation && event.sender !== main()?.webContents) ||
      event.senderFrame !== event.sender.mainFrame
    )
      throw Error("Invalid sender");
    return handleSimulation(request, simulation, {
      open,
      plugins,
      async get(key) {
        try {
          return await readFile(file(key), "utf8");
        } catch (error) {
          if (
            error instanceof Error &&
            "code" in error &&
            error.code === "ENOENT"
          )
            return undefined;
          throw error;
        }
      },
      async put(key, value) {
        await mkdir(directory, { recursive: true });
        const target = file(key);
        const temp = target + "." + crypto.randomUUID() + ".tmp";
        await writeFile(temp, value);
        await rename(temp, target);
      },
      async remove(key) {
        await rm(file(key), { force: true });
      },
    });
  });
}
