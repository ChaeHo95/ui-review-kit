# AGENTS.md

Engineering, Git, commit, pull request, and documentation guidelines for `ui-review-kit`.

## 1. Work principles

- Read `AGENTS.md` and check `git status` before changing files.
- Keep confirmed facts, assumptions, and unverified items separate.
- Scope each change strictly to the active task or pull request. Do not mix unrelated refactors, dependency swaps, or environment changes.
- Preserve existing local edits and never rewrite shared Git history without explicit approval.
- Keep root documentation limited to `README.md` and `AGENTS.md`. Do not commit temporary analysis, report, or handoff markdown files.

## 2. Package manager and runtime

- Use `pnpm` only and commit `pnpm-lock.yaml`. Never use `npm`, `yarn`, or `bun`.
- Pin the Node major version in `.nvmrc` and match `package.json#engines`.
- Pin the exact `pnpm` version in `package.json#packageManager`.
- Enforce `scripts/check-package-manager.mjs` via `preinstall`.
- Keep `strictDepBuilds: true` in `pnpm-workspace.yaml` and approve dependency build scripts only when required and verified.
- Run `pnpm peers check` after adding or updating dependencies. Resolve peer dependency mismatches immediately (for example, keep `typescript` within the version range supported by `typescript-eslint`).
- Use `pnpm install --frozen-lockfile` in CI.

## 3. Monorepo structure and TypeScript standards

- Root `package.json` must be private: `"name": "ui-review-kit-workspace"`, `"private": true`, `"license": "MIT"`, `"type": "module"`.
- Publishable CLI package lives in `packages/cli` with `"name": "ui-review-kit"`.
- Keep package boundaries strict:
  - `packages/core`: pure TypeScript Playwright collector and visual, layout, console, and network diff engine. No React or CLI argument parsing.
  - `packages/viewer`: React and Vite single-file HTML report viewer. Reads `ReviewReport` data only.
  - `packages/cli`: CLI argument parsing, runner orchestration, JSON and HTML output, terminal summary, and exit codes.
  - `examples/demo-app`: reproducible Vite fixture app with `base` and `head` modes for tests and local demos.
- TypeScript rules:
  - Enable `"strict": true` in `tsconfig.base.json`.
  - Do not hide type errors with `any`, unsafe casts, or suppression comments.
  - Use `import type` for type-only imports.
  - Validate external inputs (CLI flags, URLs, JSON payloads) at runtime instead of trusting type assertions.
- Lint and formatting:
  - ESLint Flat Config (`eslint.config.mjs`) run with `eslint . --max-warnings=0`.
  - Enforce `eqeqeq`, `prefer-const`, `no-var`, `@typescript-eslint/no-explicit-any`, `@typescript-eslint/consistent-type-imports`, and `@typescript-eslint/no-unused-vars` (ignoring `^_`).
  - Prettier config: `semi: true`, `singleQuote: true`, `trailingComma: "all"`, `tabWidth: 2`, `printWidth: 100`, `endOfLine: "lf"`.
  - Keep `.editorconfig` and `.gitattributes` (`* text=auto eol=lf`).

## 4. Reliability, security, and hygiene

- Never commit secrets, tokens, `.env` files, build outputs (`dist/`, `build/`), `.pnpm-store/`, or test artifacts.
- Validate target URLs in `packages/core` and `packages/cli` to allow `http:` and `https:` protocols only.
- Escape untrusted strings (console logs, selectors, URLs, API keys) when serializing `ReviewReport` JSON into `report.html`. Never leave unescaped `</script>`, `<!--`, `U+2028`, or `U+2029` inside inline script blocks.
- Handle timeouts, unreachable servers, missing browser binaries, and mismatched screenshot dimensions cleanly with clear error messages.
- Do not swallow errors silently or report a failed check as passed.

## 5. Git and pull request workflow

- After the initial bootstrap commit on `main`, never commit or push directly to `main`.
- Develop every change on its own branch (`chore/<topic>`, `feat/<topic>`, `fix/<topic>`, `docs/<topic>`) and open a Pull Request following `.github/pull_request_template.md`.
- Inspect `git status --short` and `git diff --staged` before every commit.
- Install Husky hooks through `scripts/prepare.mjs` (skip when `CI=true`, `HUSKY=0`, `NODE_ENV=production`, or `.git` is missing):
  - `.husky/pre-commit`: `pnpm exec lint-staged`
  - `.husky/commit-msg`: `pnpm exec commitlint --edit "$1"`
  - `.husky/pre-push`: `pnpm run check`
- In GitHub Actions workflows, use minimal `permissions` (`contents: read`) and pass untrusted metadata (such as commit SHAs or PR fields) through `env:` variables instead of direct shell interpolation.

## 6. Commit message rules

Required format:

    type(scope): English summary

    - Purpose and what changed
    - Affected scope and rationale
    - Verification: exact commands run and results
    - Remaining work: include only when applicable

- Allowed types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
- `scope` is required and uses lowercase letters, digits, `/` or `-` (for example `repo`, `core`, `viewer`, `cli`, `demo`, `ci`).
- Write header and body in English.
- Keep header length at 100 characters or fewer and omit a trailing period.
- Put one blank line after the header, followed by one or more `- ` bullet lines with no extra blank lines or free-form footers.
- Never include AI generation notices or AI co-author lines (`Generated with Claude Code`, `Co-authored-by: Claude ...`, `@anthropic.com`, Copilot, Gemini, ChatGPT, or similar).
- Do not include invisible Unicode spaces, control characters, em-dashes, middle dots, or curly quotes in commit messages.
- Enforce these rules via `scripts/commit-rules.mjs`, `commitlint.config.mjs` (`defaultIgnores: false`), and unit tests in `scripts/commit-rules.test.mjs`.

## 7. Technical writing rules

Apply these rules to commit messages, pull request descriptions, `README.md`, and code comments:

- Write clear, direct English using straight quotes (`"`, `'`), Sentence case headings, and consistent American English spelling.
- Put the main change or conclusion first, followed by concrete details supported by the diff.
- State trade-offs, scope limits, and unverified paths directly.
- Avoid invisible Unicode characters, placeholder brackets, decorative emojis, and unverified claims.
- Use imperative mood in commit headers (`add horizontal overflow detector`) and concrete subjects with active verbs in PR prose (`adds`, `splits`, `fixes`, `removes`).

## 8. Verification and completion rules

- Run `pnpm run check` and `pnpm run build` (once package build scripts exist) before opening or updating any PR.
- Add meaningful unit or integration tests for new logic. Never add placeholder scripts that pass without checking anything.
- Distinguish unit tests, mocked tests, and real browser runs clearly in verification reports.
- Never claim an unrun command passed. Report exact commands, real results, skipped checks, and remaining work.
