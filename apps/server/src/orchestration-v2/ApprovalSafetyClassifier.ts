import type {
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { CoordinatorAutoApprovalPolicy } from "@t3tools/contracts/settings";
import { isSameOrInsideProjectPath } from "@t3tools/shared/path";

export type ApprovalSafetyVerdict =
  | { readonly verdict: "auto_approve"; readonly reason: string }
  | { readonly verdict: "require_human"; readonly reason: string };

type ApprovalTurnItem = Extract<OrchestrationV2TurnItem, { readonly type: "approval_request" }>;

// Patterns that ALWAYS escalate to a human regardless of policy mode.
const DANGEROUS_COMMAND_PATTERNS: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly reason: string;
}> = [
  { pattern: /\brm\s+-[a-z]*[rf]/i, reason: "destructive file removal" },
  {
    pattern: /\b(?:rmdir|shred|unlink|mkfs|fdisk|diskutil\s+erase|dd)\b/i,
    reason: "destructive disk/file command",
  },
  { pattern: /\b(?:sudo|su|doas|pkexec)\b/i, reason: "privilege escalation" },
  {
    pattern:
      /\bgit\s+(?:push|reset\s+--hard|clean\s+-[a-z]*f|rebase|branch\s+-D|tag\s+-d|checkout\s+--\s+\.)\b/i,
    reason: "destructive or remote git mutation",
  },
  {
    pattern: /\b(?:curl|wget|fetch|http|nc|ncat|netcat|telnet|ssh|scp|sftp|rsync|ftp)\b/i,
    reason: "network or remote transfer command",
  },
  {
    pattern:
      /\b(?:npm|pnpm|yarn|bun|cargo|twine|gem|gh)\s+(?:publish|release|pr\s+merge|issue\s+delete|repo\s+delete)\b/i,
    reason: "external publish or merge action",
  },
  {
    pattern:
      /\b(?:docker\s+push|kubectl\s+(?:apply|delete|exec)|terraform\s+(?:apply|destroy)|helm\s+(?:install|upgrade|delete))\b/i,
    reason: "infrastructure mutation",
  },
  {
    pattern: /\b(?:chmod|chown|chgrp|kill|killall|pkill|shutdown|reboot|launchctl|systemctl)\b/i,
    reason: "system or process control",
  },
  {
    pattern: /\b(?:printenv|env\b|security\s+find-|op\s+read|aws\s+configure|gcloud\s+auth)\b/i,
    reason: "credential or environment inspection",
  },
  {
    pattern: /\b(?:DROP\s+(?:TABLE|DATABASE)|TRUNCATE\s+TABLE|DELETE\s+FROM)\b/i,
    reason: "destructive SQL statement",
  },
  {
    pattern: /(?:`|\$\(|<\(|>\(|>>|>\s*\/|>\s*~)/,
    reason: "shell substitution or dangerous output redirection",
  },
  {
    pattern: /\|\s*(?:sh|bash|zsh|dash|fish|python|node|perl|ruby|eval)\b/i,
    reason: "piped code execution",
  },
];

const SENSITIVE_PATH_PATTERNS: ReadonlyArray<RegExp> = [
  /(?:^|[\\/])\.env(?:\.[^\\/\s]+)?$/i,
  /(?:^|[\\/])\.ssh(?:[\\/]|$)/i,
  /(?:^|[\\/])\.aws(?:[\\/]|$)/i,
  /(?:^|[\\/])\.gnupg(?:[\\/]|$)/i,
  /(?:^|[\\/])(?:id_rsa|id_ed25519|id_ecdsa|\.netrc|\.npmrc|\.pypirc|credentials\.json|secrets?\.(?:json|ya?ml|toml))$/i,
  /^\/(?:etc|usr|bin|sbin|System|Library|var\/root)\b/,
];

// Read-only inspection commands allowed when allowReadOnlyCommands !== false.
const SAFE_READONLY_COMMAND_PREFIXES: ReadonlyArray<string> = [
  "ls",
  "pwd",
  "cat",
  "head",
  "tail",
  "wc",
  "file",
  "stat",
  "find",
  "rg",
  "grep",
  "ag",
  "fd",
  "tree",
  "which",
  "whereis",
  "echo",
  "printf",
  "git status",
  "git diff",
  "git log",
  "git show",
  "git branch",
  "git rev-parse",
  "git ls-files",
  "git grep",
  "git blame",
  "git merge-base",
  "jq",
  "yq",
  "sort",
  "uniq",
  "cut",
  "awk",
  "sed -n",
  "diff",
];

// Local test, lint, typecheck, and build commands allowed when allowTestAndLintCommands !== false.
const SAFE_TEST_AND_LINT_COMMAND_PREFIXES: ReadonlyArray<string> = [
  "npm test",
  "npm run test",
  "npm run lint",
  "npm run check",
  "npm run typecheck",
  "npm run build",
  "pnpm test",
  "pnpm run test",
  "pnpm lint",
  "pnpm check",
  "pnpm typecheck",
  "pnpm build",
  "pnpm vitest",
  "pnpm tsc",
  "yarn test",
  "yarn lint",
  "yarn typecheck",
  "yarn build",
  "bun test",
  "vp test",
  "vp check",
  "vp run check",
  "vp run i18n:check",
  "vp run test",
  "vp run lint",
  "vp fmt --check",
  "vitest",
  "jest",
  "pytest",
  "python -m pytest",
  "python3 -m pytest",
  "go test",
  "go vet",
  "cargo test",
  "cargo check",
  "cargo clippy",
  "tsc",
  "npx tsc",
  "npx vitest",
  "npx eslint",
  "eslint",
  "oxlint",
  "ruff check",
  "mypy",
  "flake8",
];

function containsSensitivePath(text: string): boolean {
  const tokens = text.split(/[\s"'`=:,;()]+/).filter(Boolean);
  for (const token of tokens) {
    if (SENSITIVE_PATH_PATTERNS.some((pattern) => pattern.test(token))) {
      return true;
    }
  }
  return false;
}

function matchesPrefix(segment: string, prefixes: ReadonlyArray<string>): string | null {
  const normalized = segment.trim().replace(/\s+/g, " ");
  const lower = normalized.toLowerCase();
  for (const rawPrefix of prefixes) {
    const prefix = rawPrefix.trim().replace(/\s+/g, " ").toLowerCase();
    if (!prefix) continue;
    if (lower === prefix || lower.startsWith(`${prefix} `)) {
      return rawPrefix.trim();
    }
  }
  return null;
}

function splitChainedCommand(command: string): Array<string> | null {
  // Reject newlines, background `&`, and single `>` file redirections outside safe cases.
  if (/[\r\n]/.test(command)) return null;
  if (/(^|[^&])&([^&]|$)/.test(command)) return null;
  if (/(^|[^>])>(?!&[12]\b)/.test(command)) return null;
  // Split on `&&`, `||`, `;`, `|` (simple non-quoted split; quotes with metacharacters stay conservative).
  const segments = command
    .split(/\s*(?:&&|\|\||;|\|)\s*/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return segments.length > 0 ? segments : null;
}

function extractCommandText(approvalItem: ApprovalTurnItem | undefined): string | null {
  const prompt = approvalItem?.prompt?.trim();
  if (!prompt || prompt.length === 0) return null;
  // Strip common provider prefixes like "Run command: `...`" or "$ ...".
  const stripped = prompt
    .replace(/^(?:run(?:\s+shell)?\s+command|execute|command)\s*:\s*/i, "")
    .replace(/^`([\s\S]+)`$/, "$1")
    .replace(/^\$\s+/, "")
    .trim();
  return stripped.length > 0 ? stripped : null;
}

function isInsideAllowedRoots(candidatePath: string, roots: ReadonlyArray<string>): boolean {
  if (roots.length === 0) return false;
  const trimmed = candidatePath.trim();
  if (!trimmed || trimmed.includes("..")) return false;
  // Relative paths inside the workspace are resolved against cwd/root.
  if (!trimmed.startsWith("/") && !/^[a-zA-Z]:[\\/]/.test(trimmed) && !trimmed.startsWith("~")) {
    return true;
  }
  return roots.some((root) => isSameOrInsideProjectPath(root, trimmed));
}

/**
 * Provider-agnostic deterministic safety classifier for pending runtime approval requests across
 * Claude, Codex, Gemini, ACP, OpenCode, and Pi workers. Always fails closed (escalates to human)
 * when uncertain, on user questions, on sensitive paths, or on dangerous shell patterns.
 */
export function classifyApprovalRequest(input: {
  readonly policy: CoordinatorAutoApprovalPolicy | undefined;
  readonly request: Pick<OrchestrationV2RuntimeRequest, "kind" | "status" | "responseCapability">;
  readonly approvalItem: ApprovalTurnItem | undefined;
  readonly workspaceRoot: string | null;
  readonly worktreePath: string | null;
}): ApprovalSafetyVerdict {
  const mode = input.policy?.mode ?? "off";
  if (mode === "off") {
    return { verdict: "require_human", reason: "Auto-approval classifier is off." };
  }
  if (input.request.status !== "pending") {
    return { verdict: "require_human", reason: "Request is not pending." };
  }
  if (input.request.responseCapability.type !== "live") {
    return { verdict: "require_human", reason: "Request is not live-resumable." };
  }
  if (
    input.request.kind !== "command" &&
    input.request.kind !== "file-read" &&
    input.request.kind !== "file-change"
  ) {
    return {
      verdict: "require_human",
      reason: `Request kind "${input.request.kind}" always requires human review.`,
    };
  }
  if (input.approvalItem?.fullAccessOverride !== undefined) {
    return {
      verdict: "require_human",
      reason: "Full-access escalation always requires human review.",
    };
  }
  if (input.approvalItem?.pushHooks !== undefined) {
    return {
      verdict: "require_human",
      reason: "Git push hook approval always requires human review.",
    };
  }
  if (input.approvalItem?.appName !== undefined) {
    return { verdict: "require_human", reason: "MCP app elicitation requires human review." };
  }

  const allowedRoots = [input.workspaceRoot, input.worktreePath].filter(
    (root): root is string => root !== null && root.trim().length > 0,
  );

  // 1. File reads: allow inside project/worktree roots as long as not a secret file.
  if (input.request.kind === "file-read") {
    const target = input.approvalItem?.prompt?.trim() ?? "";
    if (containsSensitivePath(target)) {
      return {
        verdict: "require_human",
        reason: "File read targets a sensitive credential/env path.",
      };
    }
    if (target.length > 0 && !isInsideAllowedRoots(target, allowedRoots)) {
      return {
        verdict: "require_human",
        reason: "File read targets a path outside the project workspace.",
      };
    }
    return { verdict: "auto_approve", reason: "Safe workspace file read." };
  }

  // 2. File edits: only allowed in `workspace_edits_and_tests` mode, strictly inside project/worktree, never secrets.
  if (input.request.kind === "file-change") {
    if (mode !== "workspace_edits_and_tests") {
      return {
        verdict: "require_human",
        reason: "File edits require human approval in safe_reads_and_tests mode.",
      };
    }
    const target = input.approvalItem?.prompt?.trim() ?? "";
    if (target.length === 0) {
      return { verdict: "require_human", reason: "File edit target path could not be verified." };
    }
    if (containsSensitivePath(target)) {
      return {
        verdict: "require_human",
        reason: "File edit targets a sensitive credential/env path.",
      };
    }
    if (!isInsideAllowedRoots(target, allowedRoots)) {
      return {
        verdict: "require_human",
        reason: "File edit targets a path outside the project workspace.",
      };
    }
    return { verdict: "auto_approve", reason: "Safe in-workspace file edit." };
  }

  // 3. Shell commands: inspect every chained segment against denylist + allowlist.
  const command = extractCommandText(input.approvalItem);
  if (command === null) {
    return { verdict: "require_human", reason: "Command text was empty or unavailable." };
  }
  for (const rule of DANGEROUS_COMMAND_PATTERNS) {
    if (rule.pattern.test(command)) {
      return { verdict: "require_human", reason: `Blocked by safety rule: ${rule.reason}.` };
    }
  }
  if (containsSensitivePath(command)) {
    return {
      verdict: "require_human",
      reason: "Command references a sensitive credential/env path.",
    };
  }
  const segments = splitChainedCommand(command);
  if (segments === null) {
    return {
      verdict: "require_human",
      reason: "Command contains unsupported multiline or redirection syntax.",
    };
  }

  const allowReads = input.policy?.allowReadOnlyCommands !== false;
  const allowTests = input.policy?.allowTestAndLintCommands !== false;
  const customPrefixes = (input.policy?.extraSafeCommandPrefixes ?? [])
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  const allowedPrefixes: Array<string> = [
    ...(allowReads ? SAFE_READONLY_COMMAND_PREFIXES : []),
    ...(allowTests ? SAFE_TEST_AND_LINT_COMMAND_PREFIXES : []),
    ...customPrefixes,
  ];
  if (allowedPrefixes.length === 0) {
    return { verdict: "require_human", reason: "No safe command categories are enabled." };
  }

  const matchedReasons: Array<string> = [];
  for (const segment of segments) {
    // Allow simple leading `cd <relative-or-workspace-dir>` segment before a safe command.
    if (/^cd\s+\S+$/i.test(segment)) {
      const targetDir = segment
        .slice(3)
        .trim()
        .replace(/^["']|["']$/g, "");
      if (isInsideAllowedRoots(targetDir, allowedRoots)) {
        matchedReasons.push("cd");
        continue;
      }
      return {
        verdict: "require_human",
        reason: "Command changes directory outside the workspace.",
      };
    }
    const matched = matchesPrefix(segment, allowedPrefixes);
    if (matched === null) {
      return {
        verdict: "require_human",
        reason: `Command segment "${segment.slice(0, 48)}" is not in the safe allowlist.`,
      };
    }
    matchedReasons.push(matched);
  }

  return {
    verdict: "auto_approve",
    reason: `Matched safe command allowlist (${matchedReasons.join(", ")}).`,
  };
}
