import {
  validateAttribution,
  validateMessage,
  validateWritingStyle,
} from './scripts/commit-rules.mjs';

export default {
  extends: ['@commitlint/config-conventional'],
  defaultIgnores: false,
  plugins: [
    {
      rules: {
        'project-message': (parsed) => validateMessage(parsed.raw ?? ''),
        'no-ai-attribution': (parsed) => validateAttribution(parsed.raw ?? ''),
        'writing-style': (parsed) => validateWritingStyle(parsed.raw ?? ''),
      },
    },
  ],
  rules: {
    'project-message': [2, 'always'],
    'no-ai-attribution': [2, 'always'],
    'writing-style': [2, 'always'],
    'scope-empty': [2, 'never'],
    'subject-case': [0],
    'subject-full-stop': [2, 'never', '.'],
    'header-max-length': [2, 'always', 100],
    'body-max-line-length': [0],
    'footer-max-line-length': [0],
  },
};
