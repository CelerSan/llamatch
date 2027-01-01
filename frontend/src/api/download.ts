import { saveFile } from "../artifacts/artifactExport.ts";
import { errorFromResponse, languageHeader, unreachable } from "./client.ts";

/** Downloads a file made by the server, under the name it gives; returns that name. Throws an
 * ApiError when it is refused. */
export async function downloadFile(path: string, fallback: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { credentials: "same-origin", headers: languageHeader() });
  } catch {
    throw unreachable();
  }
  if (!response.ok) throw await errorFromResponse(response);
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? fallback;
  saveFile(name, await response.blob());
  return name;
}
