import { parseCompareArgs } from './cli-args/compare.js';
import { parseInspectArgs } from './cli-args/inspect.js';
import { CliUsageError, type ParseArgsEnv, type ParsedCliArgs } from './cli-args/types.js';
import { flagName } from './input-rules.js';

export type { FailOnMode, InspectFailOnMode } from './config.js';
export { CliUsageError } from './cli-args/types.js';
export type {
  ParseArgsEnv,
  ParsedCliArgs,
  ParsedGitRefArgs,
  ParsedInspectArgs,
  ParsedRunArgs,
} from './cli-args/types.js';
export { parseColorScheme, parseViewports } from './cli-args/validators.js';

export function parseCliArgs(argv: string[], env: ParseArgsEnv = {}): ParsedCliArgs {
  const isCI = env.isCI ?? process.env.CI === 'true';
  const isTTY = env.isTTY ?? Boolean(process.stdout.isTTY);
  const cwd = env.cwd ?? process.cwd();

  if (argv[0] === 'inspect') {
    return parseInspectArgs(argv.slice(1), cwd);
  }

  if (argv[0] === 'mcp') {
    for (const token of argv.slice(1)) {
      if (token === '--help' || token === '-h') {
        return { kind: 'help' };
      }
      if (token === '--version' || token === '-v') {
        return { kind: 'version' };
      }
      const name = flagName(token);
      throw new CliUsageError(
        `Unknown argument${name ? ` "${name}"` : ''} for mcp. Run "ui-review-kit mcp" with no extra flags.`,
      );
    }
    return { kind: 'mcp' };
  }

  return parseCompareArgs(argv, cwd, isCI, isTTY);
}
