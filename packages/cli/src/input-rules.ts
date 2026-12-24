import { validateHeaderName } from 'node:http';

// A wrong value can be a secret, for example a header without quotes. The errors about these rules
// name the field and never repeat the value.

export const HEADER_KEY_RULE =
  'has a key that is not a valid header name. Use the name as the key and the value as its value.';
export const HEADER_VALUE_RULE = 'contains a line break or a control character.';
export const FILE_PATH_RULE = 'takes the path of a file, not its content.';

export function isHeaderName(name: string): boolean {
  try {
    validateHeaderName(name);
    return true;
  } catch {
    return false;
  }
}

/** The browser sends a control character as it is, and a server can refuse the whole request. */
export function isHeaderValue(value: string): boolean {
  // eslint-disable-next-line no-control-regex
  return !/[\0-\x08\n-\x1f\x7f]/.test(value);
}

/** True for JSON text, plain or in base64, that was passed in place of the path of its file. */
export function isFileContent(value: string): boolean {
  return /^\s*[{[][^]*"/.test(value) || /^\s*(?:e[wy]|W[ws3y])[\w+/=-]{40,}\s*$/.test(value);
}

/** The name of a flag without its value, or undefined when the argument is not a flag. */
export function flagName(argument: string): string | undefined {
  return /^(?:--[a-z][a-z0-9-]*|-[a-z])/i.exec(argument)?.[0];
}
