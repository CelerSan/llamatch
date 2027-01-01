import i18n from "../i18n/index.ts";
import { ApiError, apiRequest } from "./client.ts";

export interface Attachment {
  id: number;
  filename: string;
  mime_type: string;
  size: number;
  /** Text, code, documents and transcribed recordings or videos: rough size of their text
   * for the model (null for images). */
  tokens?: number | null;
  /** Videos: still images kept (the first one is the thumbnail), length in seconds and
   * picture size (to estimate what they cost a model). */
  frames?: number | null;
  duration?: number | null;
  width?: number | null;
  height?: number | null;
}

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
/** Text and code files offered by the file picker (with images and documents). Any other file whose content is text is
 * accepted too: the server decides from the content, never from the name. */
export const TEXT_EXTENSIONS = [
  ".txt", ".md", ".markdown", ".rst", ".log", ".csv", ".tsv", ".json", ".jsonl", ".yaml",
  ".yml", ".toml", ".ini", ".cfg", ".conf", ".env", ".xml", ".svg", ".html", ".htm", ".css",
  ".scss", ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".py", ".ipynb", ".sh", ".bash",
  ".zsh", ".fish", ".ps1", ".bat", ".c", ".h", ".cpp", ".cc", ".hpp", ".cs", ".java", ".kt",
  ".go", ".rs", ".rb", ".php", ".swift", ".lua", ".r", ".sql", ".tex", ".vue", ".svelte",
];
export const DOCUMENT_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
];
export const AUDIO_EXTENSIONS = [".mp3", ".wav", ".ogg", ".opus", ".oga", ".flac", ".m4a"];
export const VIDEO_EXTENSIONS = [".mp4", ".m4v", ".mov", ".webm", ".mkv"];
export const FILE_ACCEPT = [
  ...IMAGE_TYPES,
  ...DOCUMENT_TYPES,
  "audio/*",
  ...AUDIO_EXTENSIONS,
  "video/*",
  ...VIDEO_EXTENSIONS,
  ".pdf",
  ".docx",
  ".pptx",
  "text/*",
  ...TEXT_EXTENSIONS,
].join(",");
/** Checked again by the server (which also reads the file's content). */
export const MAX_FILE_MB = 10;

export const isImageType = (mimeType: string | null | undefined) =>
  !!mimeType && IMAGE_TYPES.includes(mimeType);

/** A recording: transcribed by the server while it is uploaded (can take a while). */
export const isAudioFile = (file: { type: string; name: string }) =>
  file.type.startsWith("audio/") ||
  AUDIO_EXTENSIONS.some((extension) => file.name.toLowerCase().endsWith(extension));

/** A video: still images kept and sound transcribed by the server while it is uploaded. */
export const isVideoFile = (file: { type: string; name: string }) =>
  file.type.startsWith("video/") ||
  VIDEO_EXTENSIONS.some((extension) => file.name.toLowerCase().endsWith(extension));

/** Thumbnail of a video: the first still image kept from it. */
export const videoThumbnailUrl = (id: number) => `/api/attachments/${id}/frames/1`;

/** Thumbnail of an attachment, if it has one (images and videos). */
export function thumbnailUrl(attachment: { id: number; mime_type: string; frames?: number | null }) {
  if (attachment.mime_type.startsWith("image/")) return attachmentUrl(attachment.id);
  if (attachment.mime_type.startsWith("video/") && attachment.frames !== 0) {
    return videoThumbnailUrl(attachment.id);
  }
  return null;
}

/** The model chosen in the input: it decides how recordings are transcribed. */
export type UploadModel = { provider_id: number; model_id: string } | null | undefined;

export const attachmentUrl = (id: number) => `/api/attachments/${id}`;

export function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new ApiError(0, i18n.t("common:files.unreadable")));
    reader.readAsDataURL(file);
  });
}

/** Checks then uploads a file (image, document, recording, text or code); returns it with a preview (data URL)
 * for images. The server reads the content and refuses what it cannot use. */
export async function uploadFile(
  file: File,
  model?: UploadModel,
): Promise<{ attachment: Attachment; preview: string | null }> {
  if (file.type.startsWith("image/") && !isImageType(file.type)) {
    throw new ApiError(0, i18n.t("common:files.image_type"));
  }
  if (file.size > MAX_FILE_MB * 1024 * 1024) {
    throw new ApiError(0, i18n.t("common:files.too_big", { max: MAX_FILE_MB }));
  }
  if (file.size === 0) throw new ApiError(0, i18n.t("common:files.empty"));
  const data = await readAsDataUrl(file);
  const attachment = await apiRequest<Attachment>("/attachments", {
    method: "POST",
    json: {
      filename: file.name || "fichier",
      data_base64: data,
      ...(model ? { provider_id: model.provider_id, model: model.model_id } : {}),
    },
  });
  return {
    attachment,
    preview: isImageType(attachment.mime_type) ? data : thumbnailUrl(attachment),
  };
}
