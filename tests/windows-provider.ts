// Run after packaging on the disposable Windows runner. No live provider or account is needed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Accounts } from '../packages/providers/src/accounts.ts';

if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true') throw Error('Windows CI only');
const root = mkdtempSync(join(tmpdir(), 'hive npm test-'));
const script = join(root, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
const report = join(root, 'console.json');
const previousPath = process.env.PATH;
const probe = `
$ErrorActionPreference = 'Stop'
Add-Type -Name Window -Namespace Hive -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr handle);
[DllImport("kernel32.dll")] public static extern uint GetConsoleProcessList([Out] uint[] ids, uint count);
'@
$ids = [System.UInt32[]]::new(64)
$count = [Hive.Window]::GetConsoleProcessList($ids, $ids.Length)
@{
  visible = [Hive.Window]::IsWindowVisible([Hive.Window]::GetConsoleWindow())
  shared = $count -gt 1 -and $ids -contains [System.UInt32]$env:LAUNCHER_PID
} | ConvertTo-Json -Compress
`;
let accounts: Accounts | undefined;
try {
  mkdirSync(dirname(script), { recursive: true });
  // Keep the account protocol on the launcher's pipes. Its PowerShell child
  // deliberately makes no attempt to hide its own console.
  writeFileSync(
    script,
    `
    const {spawnSync} = require('node:child_process');
    const ps = require('node:path').join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    process.env.LAUNCHER_PID = String(process.pid);
    const child = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', '${Buffer.from(probe, 'utf16le').toString('base64')}'],
      {stdio: ['ignore','pipe','pipe'], encoding: 'utf8', timeout: 9000});
    require('node:fs').writeFileSync(${JSON.stringify(report)}, child.stdout || JSON.stringify({status:child.status, error:child.stderr || child.error?.code}));
    if (process.argv[2] === 'app-server') {
      require('node:readline').createInterface({input:process.stdin}).on('line', line => {
        const {id, method} = JSON.parse(line);
        if (method === 'initialize') console.log(JSON.stringify({id,result:{}}));
        if (method === 'account/read') console.log(JSON.stringify({id,result:{account:{type:'chatgpt',email:'test@example.invalid'}}}));
      });
    }
  `,
  );
  process.env.PATH = [root, dirname(process.execPath), previousPath].join(';');
  // The old launcher is diagnostic only. Its helper can hang on a noninteractive desktop.
  spawnSync(resolve('release/Hive-win32-x64/Hive.exe'), [script, '--version'], {
    cwd: root,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    windowsHide: true,
    timeout: 15000,
  });
  try {
    console.log('Electron npm host', readFileSync(report, 'utf8'));
  } catch {
    console.log('No comparison available from the old launcher');
  }
  rmSync(report, { force: true });
  accounts = new Accounts(root, ['codex']);
  await accounts.connect('codex', 'Fixture');
  const [{ id }] = accounts.list();
  await accounts.refresh(id);
  accounts.confirm(id);
  accounts.close();
  accounts = new Accounts(root, ['codex']);
  for (const step of ['startup', 'before a turn']) {
    rmSync(report, { force: true });
    if (step === 'startup') await accounts.refreshAll();
    else await accounts.refresh(id);
    const current = JSON.parse(readFileSync(report, 'utf8'));
    console.log('Account verification', step, current);
    assert.deepEqual(current, { visible: false, shared: true });
    assert.ok(accounts.list()[0].connected);
  }
} finally {
  accounts?.close();
  process.env.PATH = previousPath;
  rmSync(root, { recursive: true, force: true, maxRetries: 4 });
}
