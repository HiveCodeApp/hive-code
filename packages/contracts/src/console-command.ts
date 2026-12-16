// Host-only launch data. The renderer may request a sign-in, never supply or receive this object.
export type ConsoleCommand = {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd: string;
  title: string;
};

// Keep the OS, CLI discovery and network settings needed for interactive sign-in.
// In particular, do not forward ambient tokens, debugging flags, browser commands
// or Node startup hooks. The caller chooses the one CLI configuration directory.
const loginKeys = new Set([
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'TEMP',
  'TMP',
  'TMPDIR',
  'HOME',
  'HOMEDRIVE',
  'HOMEPATH',
  'USERNAME',
  'USER',
  'USERPROFILE',
  'USERDOMAIN',
  'LOCALAPPDATA',
  'APPDATA',
  'PROGRAMDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'PROGRAMW6432',
  'PROCESSOR_ARCHITECTURE',
  'OS',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'XDG_CONFIG_HOME',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'ALL_PROXY',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'NODE_EXTRA_CA_CERTS',
]);

export function loginEnvironment(
  source: NodeJS.ProcessEnv,
  directory?: 'CODEX_HOME' | 'CLAUDE_CONFIG_DIR',
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(source)) {
    const upper = key.toUpperCase();
    if (
      value !== undefined &&
      (loginKeys.has(upper) ||
        upper === directory ||
        // Set by profileEnv to a folder inside the same account.
        (directory === 'CLAUDE_CONFIG_DIR' && upper === 'ANTHROPIC_CONFIG_DIR'))
    )
      env[key] = value;
  }
  return env;
}
