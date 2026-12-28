import type { SheetId } from "@mamep2026/domain";
import type { Capture } from "./capture";
import { create } from "zustand";
const captures = new Set<Capture>();
const mounted = new Set<() => void>();

export function findCapture(sheetId: SheetId, id: string) {
  return [...captures].find(c => c.sheetId === sheetId && c.id === id);
}

export function onCaptureMount(listener: () => void) {
  mounted.add(listener);
  return () => mounted.delete(listener);
}

export function registerCapture(capture: Capture) {
  captures.add(capture);
  for (const listener of mounted) listener();
  return () => {
    captures.delete(capture);
  };
}
type Prompt = { affected: Capture[]; resume: Capture[]; accept: () => void };
export const useProtection = create(() => ({
  epoch: 0,
  saving: null as Capture | null,
  prompt: null as Prompt | null,
}));
let approved = false;
export function protectTraces(sheetId: SheetId | undefined, accept: () => void) {
  if (approved) return false;
  const affected = [...captures].filter((c) => (!sheetId || c.sheetId === sheetId) && c.dirty);
  if (!affected.length) return false;
  if (useProtection.getState().prompt) return true;
  const resume = affected.filter((c) => c.active);
  for (const capture of resume) capture.pause();
  useProtection.setState({ prompt: { affected, resume, accept } });
  return true;
}
export function resolveProtection(discard: boolean) {
  const { prompt } = useProtection.getState();
  if (!prompt) return;
  useProtection.setState({ prompt: null, saving: null });
  if (!discard) {
    for (const c of prompt.resume) if (captures.has(c)) c.play();
    return;
  }
  approved = true;
  try {
    prompt.accept();
  } finally {
    approved = false;
  }
}

export function saveProtectedTraces(saved = true) {
  const { prompt } = useProtection.getState();
  if (!prompt) return;
  if (!saved) {
    resolveProtection(false);
    return;
  }
  const next = prompt.affected.find((c) => captures.has(c) && c.dirty);
  if (next) useProtection.setState({ saving: next });
  else resolveProtection(true);
}
