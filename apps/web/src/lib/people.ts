/** How a customer is named in the console: their @username when known, else the account ID. */
export function displayName(igId: string, username?: string | null): string {
  return username ? `@${username}` : igId;
}
