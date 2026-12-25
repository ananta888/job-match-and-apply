import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function setupCommand(platform, args) {
  const stepstone = args.includes('--stepstone');
  const rest = args.filter(arg => arg !== '--stepstone');
  if (platform === 'win32') {
    return ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
      'scripts/setup-integrations.ps1', ...(stepstone ? ['-WithStepStone'] : []), ...rest];
  }
  if (rest.some(arg => arg !== '--skip-browser-fetch') || (stepstone && rest.length)) {
    throw new Error('Verwende npm run setup:integrations oder npm run setup:stepstone.');
  }
  const flags = stepstone ? ['--stepstone'] : [];
  if (platform === 'darwin') return ['bash', 'scripts/setup-integrations.sh', ...flags];
  if (platform === 'linux') return [process.execPath, 'scripts/setup-integrations-linux.mjs', ...flags];
  throw new Error('Unterstützt werden Linux, macOS und Windows.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, ...args] = setupCommand(process.platform, process.argv.slice(2));
  const result = spawnSync(command, args, { cwd: resolve(import.meta.dirname, '..'), stdio: 'inherit' });
  if (result.error) console.error(result.error.message);
  process.exitCode = result.status ?? 1;
  if (!process.exitCode) console.log('App mit npm run dev neu starten → Jobsuche → MCP einrichten → Portalzugriff freigeben. Anleitung: docs/setup-job-search-mcp.md');
}
