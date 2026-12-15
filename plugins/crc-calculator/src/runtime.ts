import { serveWorker } from "@mamep2026/plugin-ui/worker";
import { activate, processAction } from "./plugin";

serveWorker(activate, processAction);
