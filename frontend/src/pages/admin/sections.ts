/** The administration: four sections, each with its pages (tabs). Names: admin:sections.<name>
 * and admin:tabs.<name>. */
export const ADMIN_SECTIONS = [
  {
    name: "users",
    pages: [
      { to: "/admin/users", name: "users" },
      { to: "/admin/settings", name: "settings" },
    ],
  },
  {
    name: "models",
    pages: [
      { to: "/admin/providers", name: "providers" },
      { to: "/admin/models", name: "models" },
      { to: "/admin/embeddings", name: "embeddings" },
    ],
  },
  {
    name: "tools",
    pages: [
      { to: "/admin/tools", name: "tools" },
      { to: "/admin/mcp", name: "mcp" },
    ],
  },
  {
    name: "system",
    pages: [
      { to: "/admin/audio", name: "audio" },
      { to: "/admin/audit", name: "audit" },
    ],
  },
] as const;

export type AdminSection = (typeof ADMIN_SECTIONS)[number];

export function isIn(section: AdminSection, pathname: string): boolean {
  return section.pages.some((page) => page.to === pathname);
}
