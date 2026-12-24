/**
 * Quotes a wrong value for an error text. A secret can end up in any argument, for example when a
 * script mixes up two variables. So only what looks like a slip is repeated: a short word, a number
 * or both, such as `tablet`, `30s` or `phone:390x`.
 */
export function quoteValue(value: string): string {
  const isSlip = /^-?(?:[a-z][a-z-]{0,19}\d{0,3})?:?[\d.,x*]{0,12}(?:ms|s|px|%)?$/i.test(value);
  return isSlip ? ` "${value}"` : '';
}
