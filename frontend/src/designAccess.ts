/** The /design page (tokens and components of the design system) is a development tool: it
 * exists only in development builds. In the production build it is left out entirely (its
 * route, its link and its code). */
export function canSeeDesignPage(_user: { role: string } | null | undefined, isDev: boolean) {
  return isDev;
}
