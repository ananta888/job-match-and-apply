/**
 * Claude Code versions whose stream-json init proof was checked against the exact
 * CLAUDE_CLI_MANIFEST argv (Read as the only tool, acceptEdits, no MCP servers, skills or
 * slash commands). 2.1.331 and 2.1.355 were verified locally on 2026-12-22.
 */
export const CLAUDE_CONFORMED_VERSIONS: readonly string[] = ['2.1.232', '2.1.233', '2.1.234', '2.1.331', '2.1.355'];

export const CLAUDE_VERSION_PATTERN = `^(?:${CLAUDE_CONFORMED_VERSIONS.map((version) => version.replaceAll('.', '\\.')).join('|')}) \\(Claude Code\\)$`;
