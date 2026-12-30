import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'vitest';
import { probeMacosSeatbelt } from './macos-seatbelt.js';

// A real macOS OS boundary test, no Claude process or API request.
it.runIf(process.platform === 'darwin')('enforces the actual native Seatbelt read/write fixture', async () => {
  const temp = await realpath(tmpdir());
  const base = await mkdtemp(join(temp, 'jma-seatbelt-ci-'));
  try { await probeMacosSeatbelt(base, '/usr/bin/true'); }
  finally { await rm(base, { recursive: true, force: true }); }
}, 30000);
