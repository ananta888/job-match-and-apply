import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Python interpreter for the local skill scripts (CV import, profile, drafting, style, language).
 * Order: PYTHON_EXECUTABLE → on macOS/Linux the integration venv created by
 * scripts/setup-integrations.sh (Python 3.12 incl. PyYAML) → `python3` (POSIX) / `python` (Windows).
 * macOS ships no `python` command, so the former hard default failed there.
 */
export function pythonExecutable(
  environment: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
  projectRoot = resolve(process.cwd(), '..'),
): string {
  const configured = environment.PYTHON_EXECUTABLE?.trim();
  if (configured) return configured;
  if (platform === 'win32') return 'python';
  const venvPython = resolve(projectRoot, 'integrations', 'job-search-mcp', '.venv', 'bin', 'python');
  return existsSync(venvPython) ? venvPython : 'python3';
}
