/**
 * Builds the result of a tool that returns JSON. The text block stays for clients that read
 * `content`, and `structuredContent` holds the same object for clients that read `outputSchema`.
 */
export function toMcpJsonResult(payload: Record<string, unknown>) {
  const text = JSON.stringify(payload);
  return {
    content: [{ type: 'text' as const, text }],
    // Parsed from the text, so both forms agree on fields that JSON leaves out.
    structuredContent: JSON.parse(text) as Record<string, unknown>,
  };
}
