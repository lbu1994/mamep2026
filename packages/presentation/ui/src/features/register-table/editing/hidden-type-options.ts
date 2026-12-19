import { createContext } from "react";

/** Table-scoped menu visibility, including pickers in memoized and virtual rows. */
export const HiddenTypeOptionsContext = createContext<readonly string[] | undefined>(undefined);
