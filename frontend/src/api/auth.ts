import { apiRequest } from "./client.ts";
import type { UserPublic } from "./setup.ts";

export interface SessionInfo {
  id: number;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  ip: string | null;
  user_agent: string | null;
  current: boolean;
}

export function login(username: string, password: string): Promise<UserPublic> {
  return apiRequest<UserPublic>("/auth/login", {
    method: "POST",
    json: { username, password },
    ignoreUnauthorized: true,
  });
}

export function logout(): Promise<void> {
  return apiRequest<void>("/auth/logout", { method: "POST", ignoreUnauthorized: true });
}

export function getMe(): Promise<UserPublic> {
  return apiRequest<UserPublic>("/auth/me", { ignoreUnauthorized: true });
}

export function updateMe(displayName: string): Promise<UserPublic> {
  return apiRequest<UserPublic>("/auth/me", {
    method: "PATCH",
    json: { display_name: displayName },
  });
}

export function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  return apiRequest<void>("/auth/me/password", {
    method: "POST",
    json: { current_password: currentPassword, new_password: newPassword },
  });
}

export function listSessions(): Promise<SessionInfo[]> {
  return apiRequest<SessionInfo[]>("/auth/sessions");
}

export function closeSession(id: number): Promise<void> {
  return apiRequest<void>(`/auth/sessions/${id}`, { method: "DELETE" });
}

export type RegistrationMode = "closed" | "approval" | "open";

export function getRegistrationMode(): Promise<{ mode: RegistrationMode }> {
  return apiRequest<{ mode: RegistrationMode }>("/auth/registration");
}

export interface RegisterPayload {
  username: string;
  display_name: string;
  password: string;
}

export function register(payload: RegisterPayload): Promise<UserPublic> {
  return apiRequest<UserPublic>("/auth/register", {
    method: "POST",
    json: payload,
    ignoreUnauthorized: true,
  });
}
