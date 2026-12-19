import { SCHEMA_VERSION } from '@ui-review-kit/core';

export const CLI_VERSION = '0.1.0';

export function formatVersion(): string {
  return `ui-review-kit v${CLI_VERSION} (schema ${SCHEMA_VERSION})`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(formatVersion());
}
