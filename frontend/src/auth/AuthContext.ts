import { createContext, useContext } from "react";
import type { UserPublic } from "../api/setup.ts";

export interface AuthState {
  /** undefined while loading, null when logged out. */
  user: UserPublic | null | undefined;
  setUser: (user: UserPublic | null) => void;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthState | null>(null);

export function useAuth(): AuthState {
  const state = useContext(AuthContext);
  if (!state) throw new Error("useAuth must be used inside <AuthProvider>");
  return state;
}
