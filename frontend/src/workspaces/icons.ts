import {
  BookOpen,
  Briefcase,
  Camera,
  Code,
  FlaskConical,
  Folder,
  Gamepad2,
  Globe,
  GraduationCap,
  Heart,
  House,
  type LucideIcon,
  Music,
  PenLine,
  Rocket,
  User,
  Wrench,
} from "lucide-react";

/** Icons offered for a workspace, by the name saved on the server. */
export const WORKSPACE_ICONS = {
  folder: Folder,
  user: User,
  house: House,
  briefcase: Briefcase,
  code: Code,
  wrench: Wrench,
  "flask-conical": FlaskConical,
  "graduation-cap": GraduationCap,
  "book-open": BookOpen,
  "pen-line": PenLine,
  globe: Globe,
  rocket: Rocket,
  heart: Heart,
  music: Music,
  camera: Camera,
  "gamepad-2": Gamepad2,
} satisfies Record<string, LucideIcon>;

export type WorkspaceIconName = keyof typeof WORKSPACE_ICONS;
export const DEFAULT_ICON: WorkspaceIconName = "folder";
export const ICON_NAMES = Object.keys(WORKSPACE_ICONS) as WorkspaceIconName[];
