import { createContext } from "react";

/** Table-scoped type allowlist, including pickers in memoized and virtual rows. */
export const AllowedTypeOptionsContext = createContext<readonly string[] | undefined>(undefined);
