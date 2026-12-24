import { classifyCliError, type AgentJsonError } from '../json-output.js';

/** The stdio tools. A tool added later joins this list and the hints below. */
export type McpToolName =
  | 'inspect_url'
  | 'compare_urls'
  | 'compare_git_ref'
  | 'get_visual_diff'
  | 'audit_url'
  | 'run_scenario'
  | 'compare_history';

export function toMcpFailure(failure: AgentJsonError['error']) {
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: JSON.stringify(failure) }],
  };
}

export function toMcpErrorResult(error: unknown, tool: McpToolName) {
  const { error: failure } = classifyCliError(error);
  switch (failure.code) {
    case 'INVALID_ARGS':
      // A damaged sign-in state has its own hint. The general one names a CLI command.
      if (failure.hint.includes('--help'))
        failure.hint = `Check the ${tool} input schema and correct the reported argument.`;
      break;
    case 'NAVIGATION_FAILED':
      failure.hint =
        tool === 'inspect_url'
          ? 'Check url and the requested route. Raise timeout only if the page needs more time.'
          : tool === 'compare_urls'
            ? 'Check baseUrl, headUrl and the requested route on both servers.'
            : 'Check the requested route on both servers and the navigation timeout.';
      break;
    case 'SERVER_START_FAILED':
      failure.hint = failure.hint
        .replaceAll('--serve-cmd', 'serveCmd')
        .replaceAll('--base-setup-cmd', 'baseSetupCmd')
        .replaceAll('--ready-timeout', 'readyTimeout')
        .replaceAll('--base-ref', 'baseRef')
        .replace(
          'pass explicit --base and --head URLs',
          'call compare_urls with baseUrl and headUrl',
        );
      break;
    case 'RUNTIME_ERROR':
      failure.hint = failure.message.startsWith('Failed to capture ')
        ? 'Check for stalled fonts or scripts. If capture needs more time, raise timeout in milliseconds.'
        : 'Check the reported cause and the out directory before you retry.';
      break;
  }
  return toMcpFailure(failure);
}
