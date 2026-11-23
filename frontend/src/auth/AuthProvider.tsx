import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { getMe, logout as apiLogout } from "../api/auth.ts";
import { onUnauthorized } from "../api/client.ts";
import type { UserPublic } from "../api/setup.ts";
import { AuthContext } from "./AuthContext.ts";

export default function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserPublic | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    getMe()
      .then((me) => !cancelled && setUser(me))
      .catch(() => !cancelled && setUser(null));
    const unsubscribe = onUnauthorized(() => setUser(null));
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiLogout();
    } finally {
      setUser(null);
    }
  }, []);

  const value = useMemo(() => ({ user, setUser, logout }), [user, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
