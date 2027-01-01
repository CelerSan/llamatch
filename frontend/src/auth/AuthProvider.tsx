import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getMe, logout as apiLogout } from "../api/auth.ts";
import { ApiError, onUnauthorized } from "../api/client.ts";
import { onServerBack } from "../api/serverLink.ts";
import type { UserPublic } from "../api/setup.ts";
import { forgetDrafts } from "../chat/messageDrafts.ts";
import { AuthContext } from "./AuthContext.ts";

export default function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserPublic | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    // The server did not say who is logged in: asked again once it answers.
    let unknown = false;
    const load = () => {
      getMe()
        .then((me) => {
          unknown = false;
          if (!cancelled) setUser(me);
        })
        .catch((error: unknown) => {
          unknown = !(error instanceof ApiError && error.status === 401);
          if (!cancelled) setUser(null);
        });
    };
    load();
    const unsubscribe = onUnauthorized(() => setUser(null));
    const stopWaiting = onServerBack(() => {
      if (unknown) load();
    });
    return () => {
      cancelled = true;
      unsubscribe();
      stopWaiting();
    };
  }, []);

  // Logged out: what was loaded for this account is forgotten, so the next one to log in on
  // this page never sees it, even for a moment.
  const queryClient = useQueryClient();
  const wasLoggedIn = useRef(false);
  useEffect(() => {
    if (user === null && wasLoggedIn.current) queryClient.removeQueries({ type: "inactive" });
    wasLoggedIn.current = !!user;
  }, [user, queryClient]);

  const logout = useCallback(async () => {
    try {
      await apiLogout();
    } finally {
      forgetDrafts();
      setUser(null);
    }
  }, []);

  const value = useMemo(() => ({ user, setUser, logout }), [user, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
