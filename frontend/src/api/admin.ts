import type { RegistrationMode } from "./auth.ts";
import { apiRequest } from "./client.ts";

export type Role = "admin" | "user" | "pending";

export interface AdminUser {
  /** Public id (step 33a). */
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  role: Role;
  is_active: boolean;
  must_change_password: boolean;
  created_at: string;
  last_login_at: string | null;
}

export interface AuditEntry {
  id: number;
  created_at: string;
  actor_username: string | null;
  action: string;
  target_username: string | null;
  details: Record<string, unknown> | null;
}

export function listUsers(q = ""): Promise<AdminUser[]> {
  const query = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
  return apiRequest<AdminUser[]>(`/admin/users${query}`);
}

export function createUser(payload: {
  username: string;
  display_name: string;
  role: Role;
}): Promise<{ user: AdminUser; temporary_password: string }> {
  return apiRequest("/admin/users", { method: "POST", json: payload });
}

export function updateUser(
  id: string,
  changes: Partial<Pick<AdminUser, "role" | "is_active" | "display_name">>,
): Promise<AdminUser> {
  return apiRequest<AdminUser>(`/admin/users/${id}`, { method: "PATCH", json: changes });
}

export function resetUserPassword(id: string): Promise<{ temporary_password: string }> {
  return apiRequest(`/admin/users/${id}/reset-password`, { method: "POST" });
}

export function deleteUser(id: string): Promise<void> {
  return apiRequest<void>(`/admin/users/${id}`, { method: "DELETE" });
}

export function getAdminSettings(): Promise<{ registration_mode: RegistrationMode }> {
  return apiRequest("/admin/settings");
}

export function updateAdminSettings(
  registrationMode: RegistrationMode,
): Promise<{ registration_mode: RegistrationMode }> {
  return apiRequest("/admin/settings", {
    method: "PATCH",
    json: { registration_mode: registrationMode },
  });
}

export function getAuditLog(): Promise<AuditEntry[]> {
  return apiRequest<AuditEntry[]>("/admin/audit");
}

export interface DefaultModelSetting {
  provider_id: number | null;
  model_id: string | null;
}

export const getDefaultModelSetting = () => apiRequest<DefaultModelSetting>("/admin/default-model");

/** Both null: no default model. */
export const setDefaultModelSetting = (value: DefaultModelSetting) =>
  apiRequest<DefaultModelSetting>("/admin/default-model", { method: "PUT", json: value });
