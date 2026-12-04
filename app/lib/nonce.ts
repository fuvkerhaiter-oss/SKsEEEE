import { createContext } from "react";

/** Per-request CSP nonce, provided on the server by entry.server.tsx. */
export const NonceContext = createContext<string | undefined>(undefined);
