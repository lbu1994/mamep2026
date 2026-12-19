import { createContext } from "react";

export interface CellClipboardTarget {
  text: string;
  replace?: (text: string) => boolean | void;
  canClear: boolean;
}

export const CellClipboardContext = createContext<
  (event: React.MouseEvent, target: CellClipboardTarget) => void
>(() => {});
