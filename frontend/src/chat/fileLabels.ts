import i18n from "../i18n/index.ts";
import { formatNumber } from "../i18n/format.ts";

const TYPE_NAMES: Record<string, string> = {
  "image/png": "PNG",
  "image/jpeg": "JPEG",
  "image/webp": "WebP",
  "image/gif": "GIF",
  "application/pdf": "PDF",
  "audio/mpeg": "MP3",
  "audio/wav": "WAV",
  "audio/ogg": "OGG",
  "audio/flac": "FLAC",
  "audio/mp4": "M4A",
  "audio/webm": "WebM",
  "video/mp4": "MP4",
  "video/quicktime": "MOV",
  "video/webm": "WebM",
  "video/x-matroska": "MKV",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "PowerPoint",
};

/** "PNG", "JPEG"… from the type, else the file's extension in capitals. */
export function fileTypeLabel(mimeType: string | null | undefined, name: string): string {
  if (mimeType && TYPE_NAMES[mimeType]) return TYPE_NAMES[mimeType];
  const extension = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1];
  return extension ? extension.toUpperCase() : i18n.t("common:files.generic");
}


/** "512 o", "245 Ko", "1,2 Mo", "2,1 Go". */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return i18n.t("common:units.bytes", { value: bytes });
  if (bytes < 1024 * 1024) return i18n.t("common:units.kilobytes", { value: Math.round(bytes / 1024) });
  const megabytes = bytes / (1024 * 1024);
  const [size, unit] = megabytes < 1024 ? [megabytes, "megabytes"] : [megabytes / 1024, "gigabytes"];
  const value = formatNumber(size, { maximumFractionDigits: 1 });
  return i18n.t(`common:units.${unit}`, { value });
}
