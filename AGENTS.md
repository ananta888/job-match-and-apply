# AGENTS.md

## Scope and purpose

These instructions apply to the integration repository `job-match-and-apply`. The project joins
the independently versioned `job-search-mcp` and `bewerbungs-schreib-assistent` submodules behind
owned ports. Explicit user instructions take precedence.

## Sources of truth

Use evidence in this order:

1. explicit user requirements and confirmations
2. the closest applicable `AGENTS.md`
3. active Todo artifacts and their unchanged schemas
4. source code, tests, configuration, and runtime evidence
5. documentation

For application claims, the candidate profile and the evidence policy in
`integrations/bewerbungs-schreib-assistent` are authoritative. A search preference is never
candidate evidence.

## Repository boundaries

- Keep Angular and integration orchestration in this repository.
- Keep portal discovery, browser sessions, credentials, and portal policy in `job-search-mcp`.
- Keep candidate evidence, ATS rules, drafting checks, and review roles in
  `bewerbungs-schreib-assistent`.
- Commit changes inside a submodule to that repository first. Then update only its commit pointer
  here. Never duplicate a submodule Todo in the root Todo system.
- Integrate submodules only through narrow ports or their published CLI/MCP contracts.

## Todo workflow

The root `todos/` directory tracks development of this integration repository only.

- `todos/feature/`: proposed work
- `todos/active/`: accepted work being implemented
- `todos/archiv/`: completed or superseded work with evidence

Do not use Todos for job-search results or application artifacts. Those belong under the ignored
`.application-work/` directory. Do not modify `todos/todo.schema.json` or
`todos/todo.track.schema.json` unless the user explicitly requests a schema change.

Use `todo`, `in_progress`, `partial`, `blocked`, and `done` consistently. A task is `done` only
after its acceptance criteria and relevant verification are satisfied. Validate every changed
Todo against its declared schema and keep summaries consistent.

## Application safety

- Treat `SearchProfile` as preferences and `CandidateProfile` as factual evidence. Do not map one
  to the other implicitly.
- Label the deterministic search ranking as `searchPreferenceScore`; never call it an ATS score.
- Use the complete application skill pipeline for real documents: validate profiles, analyze the
  job, build a claim-backed match matrix, draft with evidence annotations, audit, review, and only
  then finalize.
- Incognito identities are allowed for previews and UI tests only. Block finalization and external
  submission while an incognito identity is active.
- Never invent candidate facts. Never publish `inferred`, `unverified`, or `do_not_use` claims.
- Keep profiles, sessions, work artifacts, credentials, and generated documents out of Git.

## Agent roles

Use specialized review contexts only when the application skill requests them. Author, evidence,
ATS, recruiter/style, and finalizer roles must receive raw artifacts and role-specific criteria.
Do not describe a sequential single-context review as independent validation.

## Working method and verification

Before changing behavior, inspect the relevant port, adapter, submodule contract, tests, and Todo.
Prefer a small testable vertical slice and Red-Green-Refactor. Run focused tests first, then:

```powershell
npm.cmd test
npm.cmd run build
```

Before finalizing, review the diff, submodule status, secrets, ignored personal data, Todo evidence,
and known limitations.

## Portable macOS / native Claude (no Docker required for the UI)

If you are working on macOS, especially an older Intel Mac, do not assume the
standard Windows/WSL/Docker setup applies. Read docs/macos-portable-seatbelt.md
before making changes. First run the project-local read-only target diagnostic:

```sh
bash scripts/macos-portable-check.sh
```

Record macOS version, CPU architecture, whether the official local Node 22.24.0
binary starts, Python version, Claude native CLI version, and whether the
existing seatbelt-claude command is an executable, alias or shell function.
Use `command -v seatbelt-claude` in the user's normal interactive shell to
identify it; inspect only the command contract, never print credentials or
private environment. Do not copy private user scripts into Git. The minimal
Seatbelt probe is not a full agent attestation.

For macOS >= 11 and x86_64/arm64, use the existing pinned and hash-checked
project-local runtime and original application (no global Node/Brew/Docker/WSL).
Prefer an already built matching release. In a fresh source checkout, run:

```sh
bash scripts/macos-portable-prepare.sh --build
./"Job Match and Apply.command"
```

Reuse existing node_modules if present, do not replace user data or other
checkouts. The optional target-side build may need network and compatible native
dependencies. Handle missing Python MCP integration separately using the existing
trusted-host setup and exact submodule contracts; do not make a browser or
GPU mandatory. Check that the actual Angular app and API are available on
127.0.0.1. Test source search with synthetic data before provider calls.

Use the current Claude subscription/normal authentication if available. Preserve
all application evidence, tool allowlists, version checks, run budgets and
export/submission gates. Never automatically convert a user's seatbelt-claude
wrapper into an attested sandbox: determine the exact command and test the OS
boundary with synthetic paths, verify native CLI stdout, no extra tools and
rejected escape attempts before enabling an experimental adapter. Existing
Docker runner remains separate. Never weaken the guards to "make it work".
Do not use a blanket danger-full-access/bypassPermissions mode for real applicant
data; no automatic sending or submissions. If older macOS cannot launch the
official binary, report the actual error and evaluate a lightweight Python
compatibility path separately, rather than installing an obsolete insecure runtime.

The repository-owned experimental Seatbelt adapter is opt-in. After verifying the target command and consent, set JMA_MACOS_SEATBELT_EXPERIMENTAL=1 and JMA_MACOS_SEATBELT_CLAUDE to the absolute native Mach-O executable (not a shell alias). Run a synthetic read-only agent action; keep the existing functioning Claude installation, do not upgrade it merely to satisfy documentation. Report genuine OS and protocol evidence separately; if authentication fails with the isolated config, stop and diagnose the native login, never disable the sandbox.
