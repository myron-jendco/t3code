import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { isWindowsAbsolutePath } from "@t3tools/shared/path";

export const PROJECT_INBOX_DIR = ".t3/inbox";
export const PROJECT_INBOX_RELATIVE_PATH = ".t3/inbox/messages.json";
const MAX_INBOX_MESSAGES = 100;

export const ProjectInboxMessageSchema = Schema.Struct({
  id: Schema.String,
  fromProjectId: Schema.String,
  fromProjectTitle: Schema.String,
  senderThreadId: Schema.NullOr(Schema.String),
  subject: Schema.String,
  body: Schema.String,
  createdAt: Schema.String,
});
export type ProjectInboxMessage = typeof ProjectInboxMessageSchema.Type;

const ProjectInboxListJson = Schema.fromJsonString(Schema.Array(ProjectInboxMessageSchema));
const decodeProjectInboxList = Schema.decodeEffect(ProjectInboxListJson);
const encodeProjectInboxList = Schema.encodeEffect(ProjectInboxListJson);

function joinWorkspacePath(workspaceRoot: string, relativePath: string): string {
  const sep = isWindowsAbsolutePath(workspaceRoot) ? "\\" : "/";
  const cleanRoot = workspaceRoot.replace(/[\\/]+$/, "");
  const cleanRel = relativePath.replace(/^[\\/]+/, "").replaceAll("/", sep);
  return `${cleanRoot}${sep}${cleanRel}`;
}

export const listProjectInboxMessages = Effect.fn("ProjectInboxStore.list")(function* (
  workspaceRoot: string,
  limit = 25,
) {
  const fs = yield* FileSystem.FileSystem;
  const fullPath = joinWorkspacePath(workspaceRoot, PROJECT_INBOX_RELATIVE_PATH);
  const raw = yield* fs.readFileString(fullPath).pipe(Effect.orElseSucceed(() => null));
  if (raw === null) return [] as Array<ProjectInboxMessage>;
  const decoded = yield* decodeProjectInboxList(raw).pipe(
    Effect.orElseSucceed(() => [] as ReadonlyArray<ProjectInboxMessage>),
  );
  const messages = [...decoded];
  messages.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return messages.slice(0, Math.max(1, Math.min(MAX_INBOX_MESSAGES, limit)));
});

export const appendProjectInboxMessage = Effect.fn("ProjectInboxStore.append")(function* (
  workspaceRoot: string,
  message: ProjectInboxMessage,
) {
  const fs = yield* FileSystem.FileSystem;
  const dir = joinWorkspacePath(workspaceRoot, PROJECT_INBOX_DIR);
  yield* fs.makeDirectory(dir, { recursive: true });
  const existing = yield* listProjectInboxMessages(workspaceRoot, MAX_INBOX_MESSAGES);
  const next = [message, ...existing].slice(0, MAX_INBOX_MESSAGES);
  const fullPath = joinWorkspacePath(workspaceRoot, PROJECT_INBOX_RELATIVE_PATH);
  const serialized = yield* encodeProjectInboxList(next);
  yield* fs.writeFileString(fullPath, `${serialized}\n`);
  return message;
});
