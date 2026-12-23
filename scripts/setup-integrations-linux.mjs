// Linux counterpart of setup-integrations.ps1: installs the pinned job-search-mcp
// into its own venv, writes the private launch contract and proves it offline.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { constants } from 'node:fs';
import { access, copyFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Debian/Ubuntu ship Python without ensurepip. This pinned wheel lets setup work
// without root rights; the hash is checked before the file is used.
const PIP_WHEEL = {
  name: 'pip-26.3.1-py3-none-any.whl',
  url: 'https://files.pythonhosted.org/packages/81/58/267b69da183283de67d6f1567dca30b7725f556a5a96451a096e426097e4/pip-26.3.1-py3-none-any.whl',
  sha256: '5a08f47025d7d2502ca1434017098ba9ad26ab253cbfde8065aa4accc0d22afb'
};

export function buildLinuxLaunchContract(projectRoot) {
  return {
    contractVersion: '1.0', executionIsolation: 'trusted-host', runtimeTarget: 'linux',
    command: join(projectRoot, 'integrations', 'job-search-mcp', '.venv', 'bin', 'job-search-mcp'),
    args: [],
    env: { ALLOW_EXTERNAL_PORTALS: '0', JOB_MCP_STATE_DIR: join(projectRoot, '.local-data', 'mcp-state') }
  };
}

export function isSupportedPython(version) {
  const match = /^(\d+)\.(\d+)/.exec(String(version).trim());
  return Boolean(match) && Number(match[1]) === 3 && Number(match[2]) >= 12;
}

export function assertSha256(content, expected) {
  if (createHash('sha256').update(content).digest('hex') !== expected) {
    throw new Error('Die Prüfsumme des heruntergeladenen pip-Pakets stimmt nicht. Es wurde nicht verwendet.');
  }
}

function run(command, args, description) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`${description} ist fehlgeschlagen (${result.error?.message ?? `Exitcode ${result.status}`}).`);
}

function pythonVersion(command) {
  const result = spawnSync(command, ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])'], { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : '';
}

function findPython() {
  const configured = process.env.PYTHON_EXECUTABLE;
  const found = (configured ? [configured] : ['python3.12', 'python3'])
    .find((command) => isSupportedPython(pythonVersion(command)));
  if (!found) throw new Error('Python 3.12 oder neuer wurde nicht gefunden.');
  return found;
}

const exists = (path, mode = constants.F_OK) => access(path, mode).then(() => true, () => false);

async function installPip(venvPython) {
  if (spawnSync(venvPython, ['-m', 'pip', '--version'], { stdio: 'ignore' }).status === 0) return;
  const directory = await mkdtemp(join(tmpdir(), 'job-mcp-pip-'));
  try {
    const response = await fetch(PIP_WHEEL.url, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`pip konnte nicht geladen werden (HTTP ${response.status}).`);
    const content = Buffer.from(await response.arrayBuffer());
    assertSha256(content, PIP_WHEEL.sha256);
    const wheel = join(directory, PIP_WHEEL.name);
    await writeFile(wheel, content);
    run(venvPython, [join(wheel, 'pip'), 'install', '--no-input', '--no-index', wheel], 'Installation von pip in der Venv');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

// The browser is only needed for browser portals such as StepStone. Its download is
// larger than 1 GB: buffer it on disk, because /tmp is often backed by RAM. Upstream
// exits with 0 even after a broken download, so the installation is checked separately.
async function installBrowser(venvPython, localData) {
  const directory = await mkdtemp(join(localData, 'browser-download-'));
  try {
    spawnSync(venvPython, ['-m', 'camoufox', 'fetch'], { stdio: 'inherit', env: { ...process.env, TMPDIR: directory } });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  return spawnSync(venvPython, ['-c', 'from camoufox.pkgman import camoufox_path, launch_path; camoufox_path(download_if_missing=False); launch_path()'],
    { stdio: 'ignore' }).status === 0;
}

async function copyIfMissing(source, target) {
  await copyFile(source, target, constants.COPYFILE_EXCL)
    .catch((error) => { if (error.code !== 'EEXIST') throw error; });
}

async function main() {
  if (process.platform !== 'linux') throw new Error('Dieses Setup ist für Linux. Unter Windows: npm run setup:integrations');
  const skipBrowser = process.argv.includes('--skip-browser-fetch');
  const projectRoot = resolve(import.meta.dirname, '..');
  const integrations = join(projectRoot, 'integrations');
  const mcpRoot = join(integrations, 'job-search-mcp');
  const venv = join(mcpRoot, '.venv');
  const venvPython = join(venv, 'bin', 'python');
  const localData = join(projectRoot, '.local-data');
  const contract = buildLinuxLaunchContract(projectRoot);

  if (!await exists(join(mcpRoot, 'pyproject.toml'))) {
    run('git', ['-C', projectRoot, 'submodule', 'update', '--init', '--recursive'], 'Laden der Teilprojekte');
  }
  if (!await exists(venvPython)) run(findPython(), ['-m', 'venv', '--without-pip', venv], 'Anlegen der Python-Umgebung');
  if (!isSupportedPython(pythonVersion(venvPython))) throw new Error(`Die vorhandene Python-Umgebung ${venv} ist zu alt oder defekt.`);
  await installPip(venvPython);
  run(venvPython, ['-m', 'pip', '--disable-pip-version-check', 'install', '--no-input', '-e', mcpRoot], 'Installation des job-search-mcp');

  const profiles = join(localData, 'profiles');
  await mkdir(contract.env.JOB_MCP_STATE_DIR, { recursive: true, mode: 0o700 });
  await mkdir(profiles, { recursive: true, mode: 0o700 });
  const browserReady = skipBrowser || await installBrowser(venvPython, localData);
  const templates = join(integrations, 'bewerbungs-schreib-assistent');
  await copyIfMissing(join(templates, 'candidate-profile.example.yaml'), join(profiles, 'candidate-profile.yaml'));
  await copyIfMissing(join(templates, 'style-profile.example.yaml'), join(profiles, 'style-profile.yaml'));

  // The contract only becomes active after the offline smoke has proved it.
  const target = join(localData, 'job-search-mcp-launch.json');
  const temporary = `${target}.tmp`;
  await writeFile(temporary, `${JSON.stringify(contract, null, 2)}\n`, { mode: 0o600 });
  run('npm', ['--prefix', join(projectRoot, 'server'), 'run', 'job-mcp:smoke', '--', '--launch-contract', temporary], 'Offline-Prüfung des Suchdienstes');
  await rename(temporary, target);
  console.log(`\nFertig. Der Startvertrag liegt unter ${target}.`);
  console.log('Jobportale bleiben gesperrt, bis du sie in der App unter "Quellen & MCP" freigibst.');
  if (!browserReady) {
    console.error('\nAchtung: Der Browser für StepStone ist nicht startbereit. Alle Portale ohne Browser funktionieren trotzdem.');
    console.error('Brach der Download ab, starte den Befehl noch einmal. Sonst passen Camoufox-Paket und Browser-Version nicht zusammen.');
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(`\nFehler: ${error.message}`); process.exitCode = 1; });
}
