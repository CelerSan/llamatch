import { apiRequest } from "./client.ts";

export interface SetupStatus {
  needs_setup: boolean;
}

export interface SetupPayload {
  username: string;
  display_name: string;
  password: string;
  /** Written in the server's log at start-up (step 33b). */
  setup_code: string;
}

export interface UserPublic {
  /** Public id (step 33a). */
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  role: "admin" | "user" | "pending";
  must_change_password: boolean;
}

export function getSetupStatus(): Promise<SetupStatus> {
  return apiRequest<SetupStatus>("/setup/status");
}

export function runSetup(payload: SetupPayload): Promise<UserPublic> {
  return apiRequest<UserPublic>("/setup", { method: "POST", json: payload });
}
