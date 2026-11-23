import type { AvailableModel } from "./chat.ts";
import { apiRequest } from "./client.ts";
import type { Visibility } from "./providers.ts";

/** A model of the administration's library (step 30 retouches). */
export interface LibraryModel extends AvailableModel {
  visibility: Visibility;
  /** "default": offered for new conversations; "title": writes the conversation titles. */
  roles: ("default" | "title")[];
  /** Holds a role but its server no longer lists it. */
  missing: boolean;
}

export interface LibraryProvider {
  id: number;
  name: string;
  type: string;
  enabled: boolean;
  /** Its models could not be listed. */
  error: string | null;
  models: LibraryModel[];
}

export const LIBRARY_KEY = ["admin", "library"];

export const getLibrary = () => apiRequest<LibraryProvider[]>("/admin/models");

export const setFavorite = (provider_id: number, model_id: string, favorite: boolean) =>
  apiRequest<void>("/admin/models/favorite", {
    method: "PUT",
    json: { provider_id, model_id, favorite },
  });

/** Both null: the conversation's own model writes its title. */
export interface ModelChoiceRef {
  provider_id: number | null;
  model_id: string | null;
}

export const setTitleModel = (choice: ModelChoiceRef) =>
  apiRequest<ModelChoiceRef>("/admin/models/title-model", { method: "PUT", json: choice });
