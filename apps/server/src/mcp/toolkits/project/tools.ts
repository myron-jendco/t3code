import { McpAttachmentInput } from "../attachment/input.ts";
import {
  GitRefName,
  NonBlankString,
  NonNegativeInt,
  TrimmedNonEmptyString,
  ThreadId,
  RunId,
  ProjectId,
} from "@t3tools/contracts/baseSchemas";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  OrchestrationV2DelegatedFrom,
  OrchestrationV2WorkflowOrigin,
  OrchestrationV2RunStatus,
} from "@t3tools/contracts/orchestrationV2";
import {
  clampedPositiveInt,
  OrchestratorMcpClientRequestId,
  OrchestratorMcpEnvironmentTarget,
  OrchestratorMcpFailure,
  OrchestratorMcpModelSelection,
  OrchestratorMcpThreadImportInput,
  OrchestratorMcpThreadImportResult,
} from "@t3tools/contracts/orchestratorMcp";
import {
  PROJECT_TRACKED_FOLDERS_MAX,
  Project,
  ProjectCreatePayload,
  ProjectUpdatePayload,
} from "@t3tools/contracts/project";
import { RepositoryIdentity } from "@t3tools/contracts/environment";
import { RuntimeMode, ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import {
  SourceControlCloneRepositoryInput,
  SourceControlCloneRepositoryResult,
} from "@t3tools/contracts/sourceControl";
import * as FileSystem from "effect/FileSystem";
import * as DocumentText from "../../../provider/DocumentText.ts";
import * as ServerConfig from "../../../config.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as ThreadImportService from "../../../orchestration-v2/ThreadImportService.ts";
import * as HandoffImport from "../../../peer/handoff/HandoffImport.ts";
import * as ThreadLaunchService from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ProjectCloneTracker from "../../../project/ProjectCloneTracker.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as ProjectMemoryStore from "../../../workspace/ProjectMemoryStore.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as SourceControlRepositoryService from "../../../sourceControl/SourceControlRepositoryService.ts";
import * as GitVcsDriver from "../../../vcs/GitVcsDriver.ts";
import * as LaunchNotices from "../../LaunchNotices.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  success: Project,
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProjectService.ProjectService,
    ServerSettings.ServerSettingsService,
    SecureRandom.SecureRandom,
  ],
};
/**
 * A listed project. Clients outside a thread get every `Project` field. An agent's rows only
 * identify the project; `t3_project_read` returns the rest.
 */
const ProjectListRow = Schema.Struct({
  ...Project.fields,
  repositoryIdentity: Schema.optional(
    Schema.NullOr(RepositoryIdentity.mapFields(Struct.mapPick(["locator"], Schema.optional))),
  ),
  ...Struct.map(
    Struct.pick(Project.fields, [
      "defaultModelSelection",
      "scripts",
      "createdAt",
      "updatedAt",
      "deletedAt",
    ]),
    Schema.optional,
  ),
});
export type ProjectListRow = typeof ProjectListRow.Type;
const ProjectListTool = Tool.make("t3_project_list", {
  ...shared,
  description: "List projects. Pages can shift.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    cursor: Schema.optional(NonNegativeInt),
    limit: Schema.optional(clampedPositiveInt(100)),
  }),
  success: Schema.Struct({
    projects: Schema.Array(ProjectListRow),
    nextCursor: Schema.NullOr(NonNegativeInt),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);
const ProjectReadTool = Tool.make("t3_project_read", {
  ...shared,
  description: "Read one project: workspace and saved scripts.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: ProjectId,
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);
const ProjectCreateTool = Tool.make("t3_project_create", {
  ...shared,
  description:
    "Register a project folder. `createWorkspaceRootIfMissing` creates it; a registered folder is rejected. No `workspaceRoot`: makes a git repo from `title` with README, icon, first commit (`commitError` on failure; project still exists). Clone first with `t3_project_clone` if needed.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    ...ProjectCreatePayload.fields,
    workspaceRoot: Schema.optional(ProjectCreatePayload.fields.workspaceRoot),
    defaultModelSelection: Schema.optional(Schema.NullOr(OrchestratorMcpModelSelection)),
  }),
  success: Schema.Struct({ ...Project.fields, commitError: Schema.optional(Schema.String) }),
  dependencies: [...shared.dependencies, ManagedProjectFolders.ManagedProjectFolders],
}).annotate(Tool.Destructive, true);
const ProjectUpdateTool = Tool.make("t3_project_update", {
  ...shared,
  description: "Update one project's settings. Omitted fields are unchanged.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: ProjectId,
    ...ProjectUpdatePayload.fields,
    defaultModelSelection: Schema.optional(Schema.NullOr(OrchestratorMcpModelSelection)),
  }),
}).annotate(Tool.Destructive, true);
const ProjectDeleteTool = Tool.make("t3_project_delete", {
  ...shared,
  description: "Delete one project. Nonempty needs `force: true`. Folder on disk stays.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: ProjectId,
    force: Schema.optionalKey(Schema.Boolean),
  }),
  dependencies: [
    ...shared.dependencies,
    ProjectCloneTracker.ProjectCloneTracker,
    ManagedProjectFolders.ManagedProjectFolders,
  ],
}).annotate(Tool.Destructive, true);
const ProjectCloneTool = Tool.make("t3_project_clone", {
  ...shared,
  description:
    "Clone a repository (`destinationPath` new or empty). Register after with `t3_project_create`, with the same `environmentId`.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    ...SourceControlCloneRepositoryInput.fields,
  }),
  success: SourceControlCloneRepositoryResult,
  dependencies: [
    ...shared.dependencies,
    SourceControlRepositoryService.SourceControlRepositoryService,
  ],
})
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);
const ThreadLaunchWorkspaceStrategy = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("root"),
    branch: Schema.optional(GitRefName),
  }),
  Schema.Struct({
    type: Schema.Literal("existing_worktree"),
    worktreePath: TrimmedNonEmptyString,
    branch: Schema.optional(GitRefName),
  }),
  Schema.Struct({
    type: Schema.Literal("worktree"),
    baseRef: Schema.optional(GitRefName),
    branch: Schema.optional(GitRefName),
    startFromOrigin: Schema.optional(Schema.Boolean),
    repositories: Schema.optional(
      Schema.Array(Schema.Struct({ path: NonBlankString }))
        .check(Schema.isMaxLength(PROJECT_TRACKED_FOLDERS_MAX))
        .annotate({
          description: "Tracked Git folders to give a worktree. Default: all, or none above 8.",
        }),
    ),
  }),
]);
const ThreadLaunchTool = Tool.make("t3_thread_launch", {
  ...shared,
  description:
    "Top-level thread. Task in `message`. Inherits project, model, modes (cannot exceed yours). Outside a thread: `projectId` or `scratch`. Reuse `clientRequestId` to retry or check via `t3_thread_list`. Follow: `t3_thread_read`/`t3_thread_wait`. Cite `link`.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: Schema.optional(ProjectId),
    scratch: Schema.optional(
      Schema.Boolean.annotate({
        description:
          "No project: a new Scratch folder. Not with `projectId` or `workspaceStrategy`.",
      }),
    ),
    reviewPullRequest: Schema.optional(
      Schema.String.annotate({
        description: "Dedicated review thread's PR URL; it settles on merge.",
      }),
    ),
    title: TrimmedNonEmptyString,
    generateTitle: Schema.optional(Schema.Boolean),
    modelSelection: Schema.optional(OrchestratorMcpModelSelection),
    runtimeMode: Schema.optional(RuntimeMode),
    interactionMode: Schema.optional(ProviderInteractionMode),
    workspaceStrategy: Schema.optional(
      ThreadLaunchWorkspaceStrategy.annotate({
        description:
          "worktree: from baseRef. Honor a requested base; else independent work: remote/branch (e.g. origin/main), startFromOrigin true; no remote: local default. Stacked/unpublished: local base, startFromOrigin false. existing_worktree: bind worktreePath. root (default): project checkout, not yours. Uncommitted edits not copied.",
      }),
    ),
    message: Schema.optional(
      Schema.String.check(Schema.isMaxLength(120000)).annotate({
        description: "First prompt. Omit it and `attachments` for idle.",
      }),
    ),
    attachments: Schema.optional(Schema.Array(McpAttachmentInput).check(Schema.isMaxLength(8))),
    outputSchema: Schema.optional(
      Schema.Record(Schema.String, Schema.Json).annotate({
        description: "As in `t3_thread_send`. Needs `message`.",
      }),
    ),
    clientRequestId: Schema.optional(OrchestratorMcpClientRequestId),
    notifyOnCompletion: Schema.optional(
      Schema.Boolean.annotate({
        description:
          "Wake you once when its first run ends, only to act on its result. Best effort.",
      }),
    ),
    /** Set by a linked environment launching its agent's delegated task here; ignored otherwise. */
    delegatedFrom: Schema.optional(OrchestrationV2DelegatedFrom),
    /** Set by a linked environment whose workflow run this thread is a step of; ignored otherwise. */
    workflowRun: Schema.optional(OrchestrationV2WorkflowOrigin),
  }),
  success: Schema.Struct({
    threadId: ThreadId,
    link: Schema.optional(Schema.String),
    projectId: ProjectId,
    modelSelection: ModelSelection,
    runId: Schema.NullOr(RunId),
    status: Schema.NullOr(OrchestrationV2RunStatus),
  }),
  dependencies: [
    ...shared.dependencies,
    ThreadLaunchService.ThreadLaunchService,
    LaunchNotices.LaunchNotices,
    ManagedProjectFolders.ManagedProjectFolders,
    GitVcsDriver.GitVcsDriver,
    FileSystem.FileSystem,
    ServerConfig.ServerConfig,
    ServerSettings.ServerSettingsService,
    ProviderRegistry.ProviderRegistry,
    DocumentText.DocumentText,
    Digest.Digest,
  ],
})
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

const ThreadImportTool = Tool.make("t3_thread_import", {
  ...shared,
  description:
    "Create a thread here that continues a conversation handed off from another T3 Code environment. `messages` become its history; `continuationPrompt` starts its first run. A retry with the same `source` returns the same thread.",
  parameters: OrchestratorMcpThreadImportInput,
  success: OrchestratorMcpThreadImportResult,
  dependencies: [
    ...shared.dependencies,
    ThreadImportService.ThreadImportService,
    ProviderRegistry.ProviderRegistry,
    HandoffImport.HandoffImport,
    ManagedProjectFolders.ManagedProjectFolders,
    GitVcsDriver.GitVcsDriver,
    FileSystem.FileSystem,
  ],
})
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, true)
  // A linked environment's handoff calls this; nothing else is offered it.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.linkedCallersOnly);

const ProjectMemorySummarySchema = Schema.Struct({
  category: ProjectMemoryStore.ProjectMemoryCategory,
  slug: Schema.String,
  relativePath: Schema.String,
  title: Schema.String,
  summary: Schema.String,
  updatedAt: Schema.NullOr(Schema.String),
  sourceThreadId: Schema.NullOr(Schema.String),
});

const ProjectMemoryListTool = Tool.make("t3_project_memory_list", {
  ...shared,
  description:
    "List shared persistent project memory files (.t3/memory/MEMORY.md and typed topic files across user, feedback, project, and reference categories). Shared across all providers (Claude, OpenAI, Gemini).",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: Schema.optional(ProjectId),
    category: Schema.optional(ProjectMemoryStore.ProjectMemoryCategory),
  }),
  success: Schema.Struct({
    projectId: ProjectId,
    indexPath: Schema.String,
    hasIndex: Schema.Boolean,
    entries: Schema.Array(ProjectMemorySummarySchema),
  }),
  dependencies: [...shared.dependencies, FileSystem.FileSystem],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ProjectMemoryReadTool = Tool.make("t3_project_memory_read", {
  ...shared,
  description:
    "Read the shared project memory index (MEMORY.md when category/slug are omitted) or a specific typed topic memory entry.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: Schema.optional(ProjectId),
    category: Schema.optional(ProjectMemoryStore.ProjectMemoryCategory),
    slug: Schema.optional(TrimmedNonEmptyString),
  }),
  success: Schema.Struct({
    projectId: ProjectId,
    found: Schema.Boolean,
    relativePath: Schema.NullOr(Schema.String),
    title: Schema.NullOr(Schema.String),
    category: Schema.NullOr(ProjectMemoryStore.ProjectMemoryCategory),
    slug: Schema.NullOr(Schema.String),
    updatedAt: Schema.NullOr(Schema.String),
    content: Schema.NullOr(Schema.String),
  }),
  dependencies: [...shared.dependencies, FileSystem.FileSystem],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ProjectMemoryWriteTool = Tool.make("t3_project_memory_write", {
  ...shared,
  description:
    "Create or update a typed persistent project memory entry in .t3/memory/topics/<category>/<slug>.md and refresh .t3/memory/MEMORY.md. Distill durable user preferences, architecture decisions, pitfalls, and external references here so every provider shares one project brain.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: Schema.optional(ProjectId),
    category: ProjectMemoryStore.ProjectMemoryCategory,
    slug: TrimmedNonEmptyString,
    title: TrimmedNonEmptyString,
    content: Schema.String.check(Schema.isMaxLength(32000)),
  }),
  success: Schema.Struct({
    projectId: ProjectId,
    entry: ProjectMemorySummarySchema,
  }),
  dependencies: [...shared.dependencies, FileSystem.FileSystem],
}).annotate(Tool.Destructive, true);

const ProjectMemoryDeleteTool = Tool.make("t3_project_memory_delete", {
  ...shared,
  description:
    "Delete an outdated or superseded topic memory entry from .t3/memory/topics/<category>/<slug>.md and refresh MEMORY.md.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: Schema.optional(ProjectId),
    category: ProjectMemoryStore.ProjectMemoryCategory,
    slug: TrimmedNonEmptyString,
  }),
  success: Schema.Struct({
    projectId: ProjectId,
    deleted: Schema.Boolean,
  }),
  dependencies: [...shared.dependencies, FileSystem.FileSystem],
}).annotate(Tool.Destructive, true);

const ProjectKnowledgeListTool = Tool.make("t3_project_knowledge_list", {
  ...shared,
  description:
    "List uploaded non-git reference documents stored in the project Knowledge Vault (.t3/knowledge/) along with total vault bytes and quota.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: Schema.optional(ProjectId),
  }),
  success: Schema.Struct({
    projectId: ProjectId,
    directory: Schema.String,
    quotaBytes: Schema.Number,
    totalBytes: Schema.Number,
    files: Schema.Array(
      Schema.Struct({
        relativePath: Schema.String,
        name: Schema.String,
        byteSize: Schema.Number,
        extension: Schema.String,
        searchable: Schema.Boolean,
      }),
    ),
  }),
  dependencies: [...shared.dependencies, FileSystem.FileSystem],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ProjectKnowledgeSearchTool = Tool.make("t3_project_knowledge_search", {
  ...shared,
  description:
    "Run hybrid lexical + fuzzy chunked search over uploaded documents in the project Knowledge Vault (.t3/knowledge/) and pinned reference files.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: Schema.optional(ProjectId),
    query: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
    limit: Schema.optional(clampedPositiveInt(25)),
  }),
  success: Schema.Struct({
    projectId: ProjectId,
    query: Schema.String,
    searchedFiles: Schema.Number,
    totalChunks: Schema.Number,
    hits: Schema.Array(
      Schema.Struct({
        relativePath: Schema.String,
        heading: Schema.NullOr(Schema.String),
        lineStart: Schema.Number,
        lineEnd: Schema.Number,
        score: Schema.Number,
        excerpt: Schema.String,
      }),
    ),
  }),
  dependencies: [...shared.dependencies, FileSystem.FileSystem],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ProjectInboxMessageSchema = Schema.Struct({
  id: Schema.String,
  fromProjectId: Schema.String,
  fromProjectTitle: Schema.String,
  senderThreadId: Schema.NullOr(Schema.String),
  subject: Schema.String,
  body: Schema.String,
  createdAt: Schema.String,
});

const ProjectInboxListTool = Tool.make("t3_project_inbox_list", {
  ...shared,
  description:
    "List incoming cross-project messages delivered to this project's Coordinator inbox (.t3/inbox/messages.json).",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: Schema.optional(ProjectId),
    limit: Schema.optional(clampedPositiveInt(50)),
  }),
  success: Schema.Struct({
    projectId: ProjectId,
    messages: Schema.Array(ProjectInboxMessageSchema),
  }),
  dependencies: [...shared.dependencies, FileSystem.FileSystem],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ProjectMessageSendTool = Tool.make("t3_project_message_send", {
  ...shared,
  description:
    "Send a consent-gated cross-project message to another project's Coordinator inbox. Succeeds only if the target project enabled incoming cross-project messages or explicitly allowlisted the sender project.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    targetProjectId: ProjectId,
    subject: TrimmedNonEmptyString.check(Schema.isMaxLength(160)),
    body: Schema.String.check(Schema.isMaxLength(16000)),
  }),
  success: Schema.Struct({
    targetProjectId: ProjectId,
    message: ProjectInboxMessageSchema,
  }),
  dependencies: [...shared.dependencies, FileSystem.FileSystem],
}).annotate(Tool.Destructive, true);

export const ProjectToolkit = Toolkit.make(
  ThreadLaunchTool,
  ThreadImportTool,
  ProjectListTool,
  ProjectReadTool,
  ProjectCreateTool,
  ProjectUpdateTool,
  ProjectDeleteTool,
  ProjectCloneTool,
  ProjectMemoryListTool,
  ProjectMemoryReadTool,
  ProjectMemoryWriteTool,
  ProjectMemoryDeleteTool,
  ProjectKnowledgeListTool,
  ProjectKnowledgeSearchTool,
  ProjectInboxListTool,
  ProjectMessageSendTool,
);
