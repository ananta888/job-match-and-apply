import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export function pythonExecutable(
  environment: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
  projectRoot = resolve(process.cwd(), '..'),
): string {
  const configured = environment.PYTHON_EXECUTABLE?.trim();
  if (configured) return configured;
  const windows = platform === 'win32';
  const venvPython = resolve(projectRoot, 'integrations', 'job-search-mcp', '.venv',
    windows ? 'Scripts/python.exe' : 'bin/python');
  if (existsSync(venvPython)) return venvPython;
  return windows ? 'python' : 'python3';
}
