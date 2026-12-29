import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ProjectInboxStore from "./ProjectInboxStore.ts";
import * as ProjectKnowledgeSearch from "./ProjectKnowledgeSearch.ts";
import * as ProjectMemoryStore from "./ProjectMemoryStore.ts";

describe("ProjectMemoryStore", () => {
  it.effect("writes, lists, reads, deletes typed topic memories and maintains MEMORY.md", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-memory-test-" });

        // Seed manual notes in MEMORY.md to verify sync preserves user text.
        yield* fs.makeDirectory(path.join(root, ".t3/memory"), { recursive: true });
        yield* fs.writeFileString(
          path.join(root, ".t3/memory/MEMORY.md"),
          "# Project Memory\n\nNever bypass auth middleware in production.\n",
        );

        const first = yield* ProjectMemoryStore.writeProjectMemoryEntry(root, {
          category: "project",
          slug: "Auth Pipeline!",
          title: "Auth pipeline convention",
          content: "All HTTP routes validate bearer tokens through `requireSession`.",
          updatedAt: "2026-12-28T10:00:00.000Z",
          sourceThreadId: "thread-1",
        });
        assert.equal(first.slug, "auth-pipeline");
        assert.equal(first.relativePath, ".t3/memory/topics/project/auth-pipeline.md");

        yield* ProjectMemoryStore.writeProjectMemoryEntry(root, {
          category: "feedback",
          slug: "no-em-dash",
          title: "Avoid em dashes in UI copy",
          content: "Always use hyphens or colons in UI labels.",
          updatedAt: "2026-12-28T11:00:00.000Z",
        });

        const listed = yield* ProjectMemoryStore.listProjectMemoryEntries(root);
        assert.isTrue(listed.hasIndex);
        assert.equal(listed.entries.length, 2);
        assert.equal(listed.entries[0]?.slug, "no-em-dash");

        const indexEntry = yield* ProjectMemoryStore.readProjectMemoryEntry(root, {
          kind: "index",
        });
        assert.isNotNull(indexEntry);
        assert.include(indexEntry!.content, "Never bypass auth middleware in production.");
        assert.include(indexEntry!.content, "Auth pipeline convention");
        assert.include(indexEntry!.content, "Avoid em dashes in UI copy");

        const topicEntry = yield* ProjectMemoryStore.readProjectMemoryEntry(root, {
          kind: "topic",
          category: "project",
          slug: "auth-pipeline",
        });
        assert.isNotNull(topicEntry);
        assert.include(topicEntry!.content, "requireSession");

        const digest = yield* ProjectMemoryStore.readProjectMemoryDigestForPrompt(root);
        assert.isNotNull(digest);
        assert.include(digest!, "Never bypass auth middleware");
        assert.include(digest!, "[project/auth-pipeline]");

        const deleted = yield* ProjectMemoryStore.deleteProjectMemoryEntry(
          root,
          "project",
          "auth-pipeline",
        );
        assert.isTrue(deleted);
        const afterDelete = yield* ProjectMemoryStore.listProjectMemoryEntries(root);
        assert.equal(afterDelete.entries.length, 1);
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("ProjectKnowledgeSearch", () => {
  it.effect("lists vault docs and ranks hybrid BM25 + fuzzy trigram chunks", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-knowledge-test-" });
        const knowledgeDir = path.join(root, ".t3/knowledge");
        yield* fs.makeDirectory(knowledgeDir, { recursive: true });

        yield* fs.writeFileString(
          path.join(knowledgeDir, "billing-spec.md"),
          [
            "# Billing Architecture",
            "Stripe webhooks arrive at /api/webhooks/stripe and verify HMAC signatures.",
            "",
            "## Retry Policy",
            "Idempotency keys expire after 48 hours and failed invoices retry 3 times.",
          ].join("\n"),
        );
        yield* fs.writeFileString(
          path.join(knowledgeDir, "onboarding.md"),
          "# Team Onboarding\nClone the repository and run pnpm install.\n",
        );

        const listed = yield* ProjectKnowledgeSearch.listProjectKnowledgeFiles(root);
        assert.equal(listed.files.length, 2);
        assert.isAbove(listed.totalBytes, 50);

        const result = yield* ProjectKnowledgeSearch.searchProjectKnowledge(
          root,
          "Stripe webhook HMAC idempotency retry",
          { limit: 5 },
        );
        assert.isAbove(result.hits.length, 0);
        assert.equal(result.hits[0]?.relativePath, ".t3/knowledge/billing-spec.md");
        assert.include(result.hits[0]?.excerpt ?? "", "Idempotency keys");

        const pdfBytes = new TextEncoder().encode(
          "%PDF-1.4\n(Quarterly revenue target is 4.2M USD) Tj\n",
        );
        const extracted = ProjectKnowledgeSearch.extractTextFromPdfBytes(pdfBytes);
        assert.include(extracted, "Quarterly revenue target");
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("ProjectInboxStore", () => {
  it.effect("appends and lists cross-project messages newest-first", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-inbox-test-" });

        yield* ProjectInboxStore.appendProjectInboxMessage(root, {
          id: "msg-1",
          fromProjectId: "proj-api",
          fromProjectTitle: "API Server",
          senderThreadId: "thread-api",
          subject: "v2 pagination deployed",
          body: "Cursor field renamed to nextCursor.",
          createdAt: "2026-12-28T09:00:00.000Z",
        });
        yield* ProjectInboxStore.appendProjectInboxMessage(root, {
          id: "msg-2",
          fromProjectId: "proj-design",
          fromProjectTitle: "Design Tokens",
          senderThreadId: null,
          subject: "New spacing scale",
          body: "Updated CSS variables.",
          createdAt: "2026-12-28T10:00:00.000Z",
        });

        const messages = yield* ProjectInboxStore.listProjectInboxMessages(root);
        assert.equal(messages.length, 2);
        assert.equal(messages[0]?.id, "msg-2");
        assert.equal(messages[1]?.id, "msg-1");
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
});
