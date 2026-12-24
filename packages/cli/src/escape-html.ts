/** Escapes text for HTML content and quoted attributes. */
export function escapeHtml(value: string): string {
  return value.replace(/[<>&"'\u2028\u2029]/g, (c) => '&#' + c.charCodeAt(0) + ';');
}
