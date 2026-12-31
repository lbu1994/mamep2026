import * as vscode from "vscode";
import {
  handleSimulation,
  simulationRequest,
  type ColorThemeKind,
} from "@mamep2026/platform-api";
import { getWebviewHtml } from "./webview-html";
export function simulationHandler(
  context: vscode.ExtensionContext,
  devUrl: string | undefined,
  theme: () => ColorThemeKind,
  plugins: () => Promise<unknown>,
) {
  let child: vscode.WebviewPanel | undefined;
  const state =
    vscode.workspace.workspaceFolders || vscode.workspace.workspaceFile
      ? context.workspaceState
      : context.globalState;
  const prefix = "mamep2026.simulation.";
  async function open() {
    if (child) {
      changed();
      child.reveal();
      return;
    }
    const p = vscode.window.createWebviewPanel(
      "mamep2026.simulation",
      "Mamep2026 · Simulation",
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(context.extensionUri, "dist", "media"),
        ],
      },
    );
    child = p;
    p.onDidDispose(() => {
      if (child === p) child = undefined;
    });
    p.webview.onDidReceiveMessage((raw: unknown) => {
      receive(p, raw, true);
    });
    try {
      const html = getWebviewHtml(
        p.webview,
        context.extensionUri,
        devUrl,
        theme(),
      );
      p.webview.html = devUrl
        ? html.replace("mamepVscode=1", "mamepVscode=1&simulation=1")
        : html.replace("<html ", '<html data-simulation="1" ');
    } catch (e) {
      p.dispose();
      throw e;
    }
  }
  function receive(p: vscode.WebviewPanel, raw: unknown, simulation = false) {
    const parsed = simulationRequest.safeParse(raw);
    if (!parsed.success) return false;
    void handleSimulation(parsed.data, simulation, {
      open,
      plugins,
      async get(key) {
        return state.get<string>(prefix + key);
      },
      async put(key, value) {
        await state.update(prefix + key, value);
      },
      async remove(key) {
        await state.update(prefix + key, undefined);
      },
    }).then((reply) => {
      if (!simulation || child === p) void p.webview.postMessage(reply);
    });
    return true;
  }
  context.subscriptions.push({
    dispose() {
      child?.dispose();
    },
  });
  function changed() {
    if (child)
      void child.webview.postMessage({
        channel: "simulation",
        version: 1,
        type: "changed",
      });
  }
  return Object.assign(receive, { changed });
}
