// The two tools Hive itself offers to an agent, over MCP on loopback. Hive asks
// the owner for every call, so a CLI must not ask a second time or decide alone.

/** Distinct from any server a person is likely to have configured in Codex. */
export const keyServer = 'hive_keys';
export const keyTools = ['run_with_secrets', 'save_secrets_to_env_file'] as const;
export type KeyTool = (typeof keyTools)[number];

/** Where one turn reaches the tools. The token stops working when the turn ends. */
export type KeyAccess = { url: string; token: string };

// An owner may answer hours later. Both CLIs otherwise give up after minutes.
const wait = 7 * 86400;

const isKeyTool = (name: unknown) => keyTools.some((tool) => tool === name);

/** Contents of a private file for `--mcp-config`. The token must not be in argv. */
export function claudeKeyConfig({ url, token }: KeyAccess) {
  return {
    mcpServers: {
      [keyServer]: {
        type: 'http',
        url,
        headers: { Authorization: 'Bearer ' + token },
        timeout: wait * 1000,
        // Keep both tools listed instead of behind a tool search.
        alwaysLoad: true,
      },
    },
  };
}

export function claudeKeyTool(tool: string) {
  const prefix = `mcp__${keyServer}__`;
  return tool.startsWith(prefix) && isKeyTool(tool.slice(prefix.length));
}

/** Thread settings sent over the app server's stdin, so the token is in neither argv nor the environment. */
export function codexKeyConfig({ url, token }: KeyAccess) {
  return {
    [`mcp_servers.${keyServer}`]: {
      url,
      http_headers: { Authorization: 'Bearer ' + token },
      enabled_tools: [...keyTools],
      tool_timeout_sec: wait,
      startup_timeout_sec: 20,
      // Codex would otherwise send each call to its own reviewer, which can
      // refuse it. This applies to this server alone.
      default_tools_approval_mode: 'approve',
    },
  };
}

/** A Codex version that asks despite the setting above. */
export function codexKeyApproval(params: Record<string, unknown>) {
  const meta = params._meta as Record<string, unknown> | null | undefined;
  return (
    params.serverName === keyServer &&
    !!meta &&
    typeof meta === 'object' &&
    meta.codex_approval_kind === 'mcp_tool_call' &&
    isKeyTool(meta.tool_name)
  );
}
