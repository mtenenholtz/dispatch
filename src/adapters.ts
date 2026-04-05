import type { CommandTemplate } from "./types.ts";

const DEFAULT_TEMPLATES: Record<string, CommandTemplate> = {
  claude: {
    command: process.env.DISPATCH_CLAUDE_BIN ?? "claude",
    args: ["--print", "{prompt}"],
  },
  codex: {
    command: process.env.DISPATCH_CODEX_BIN ?? "codex",
    args: ["exec", "{prompt}"],
  },
  shell: {
    command: "bash",
    args: ["-lc", "{prompt}"],
  },
};

export function listAdapters(): string[] {
  return Object.keys(DEFAULT_TEMPLATES).sort();
}

export function getCommandTemplate(agent: string): CommandTemplate {
  const template = DEFAULT_TEMPLATES[agent];

  if (!template) {
    throw new Error(`unknown agent adapter: ${agent}`);
  }

  return template;
}
