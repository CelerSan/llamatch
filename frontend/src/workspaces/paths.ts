/** Addresses holding the workspace (step 41). Without a known workspace (list not loaded),
 * the short addresses "/" and "/c/:id" lead to the right place too. */
export const homePath = (workspaceId: string | undefined) =>
  workspaceId ? `/w/${workspaceId}` : "/";

export const conversationPath = (workspaceId: string | undefined, conversationId: string) =>
  workspaceId ? `/w/${workspaceId}/c/${conversationId}` : `/c/${conversationId}`;

export const documentsPath = (workspaceId: string) => `/w/${workspaceId}/documents`;

export const workspaceSettingsPath = (workspaceId: string) => `/w/${workspaceId}/settings`;
