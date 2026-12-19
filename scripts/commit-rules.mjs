const HEADER_REGEX =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)\([a-z0-9]+(?:[/-][a-z0-9]+)*\)!?: (\S.*)$/;
const HANGUL_REGEX = /\p{Script=Hangul}/u;
const ASCII_LETTER_REGEX = /[A-Za-z]/;
const SCISSORS_REGEX = /^# -+ >8 -+$/;
const INVISIBLE_UNICODE_CODE_POINTS = new Set([
  0x200b, 0x200c, 0x200d, 0x2060, 0xfeff, 0x00ad, 0x200e, 0x200f, 0x202f, 0x00a0,
]);
const FORBIDDEN_PUNCTUATION_REGEX = /[\u2014\u00B7\u2018\u2019\u201C\u201D]/u;

function hasInvisibleUnicode(text) {
  for (const char of text) {
    const codePoint = char.codePointAt(0);
    if (codePoint !== undefined && INVISIBLE_UNICODE_CODE_POINTS.has(codePoint)) {
      return true;
    }
  }
  return false;
}

const AI_ATTRIBUTION_PATTERNS = [
  /generated\s+(?:with|by)\s+[^\n]*(?:claude|anthropic|copilot|gemini|chatgpt|openai)/iu,
  /co-authored-by:\s*[^\n]*(?:claude|anthropic|copilot|gemini|chatgpt|openai)/iu,
  /@anthropic\.com/iu,
];

export function stripComments(message) {
  const normalized = String(message ?? '')
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n');
  const keptLines = [];

  for (const line of normalized.split('\n')) {
    if (SCISSORS_REGEX.test(line)) {
      break;
    }
    if (line.startsWith('#')) {
      continue;
    }
    keptLines.push(line);
  }

  return keptLines.join('\n');
}

export function validateMessage(message) {
  const stripped = stripComments(message);
  if (HANGUL_REGEX.test(stripped)) {
    return [false, 'Commit messages must be written in English without Korean characters.'];
  }

  const lines = stripped.split('\n');
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  if (lines.length === 0) {
    return [false, 'Commit message must not be empty.'];
  }

  const header = lines[0];
  const headerMatch = HEADER_REGEX.exec(header);
  if (!headerMatch) {
    return [false, 'Header must match "type(scope): English summary".'];
  }

  const summary = headerMatch[2];
  if (!ASCII_LETTER_REGEX.test(summary)) {
    return [false, 'Commit summary must contain ASCII English letters.'];
  }

  if (lines.length < 3 || lines[1] !== '') {
    return [false, 'Commit message must have a blank line followed by one or more "- " bullets.'];
  }

  for (let index = 2; index < lines.length; index += 1) {
    if (!/^- \S/.test(lines[index])) {
      return [
        false,
        'Commit body must contain only "- " bullet lines with no extra blank lines or footers.',
      ];
    }
  }

  return [true];
}

export function validateAttribution(message) {
  const stripped = stripComments(message);

  for (const pattern of AI_ATTRIBUTION_PATTERNS) {
    if (pattern.test(stripped)) {
      return [
        false,
        'Commit messages must not include AI generation notices or AI co-author lines.',
      ];
    }
  }

  return [true];
}

export function validateWritingStyle(message) {
  const stripped = stripComments(message);

  if (hasInvisibleUnicode(stripped)) {
    return [
      false,
      'Commit messages must not contain invisible Unicode spaces or control characters.',
    ];
  }

  if (FORBIDDEN_PUNCTUATION_REGEX.test(stripped)) {
    return [false, 'Commit messages must not contain em-dashes, middle dots, or curly quotes.'];
  }

  return [true];
}
