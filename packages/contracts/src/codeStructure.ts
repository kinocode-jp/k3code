import * as Schema from "effect/Schema";

import { PositiveInt, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const CodeRepoMapInput = Schema.Struct({
  threadId: Schema.optional(ThreadId),
  subpath: Schema.optional(TrimmedNonEmptyString),
  maxFiles: Schema.optional(PositiveInt),
});
export type CodeRepoMapInput = typeof CodeRepoMapInput.Type;

export const CodeRepoMapFile = Schema.Struct({
  path: Schema.NonEmptyString,
  symbols: Schema.Array(Schema.String),
});
export type CodeRepoMapFile = typeof CodeRepoMapFile.Type;

export const CodeRepoMapResult = Schema.Struct({
  workspaceRoot: Schema.NonEmptyString,
  totalTrackedFiles: Schema.Number,
  truncated: Schema.Boolean,
  files: Schema.Array(CodeRepoMapFile),
});
export type CodeRepoMapResult = typeof CodeRepoMapResult.Type;

export const CodeFindSymbolInput = Schema.Struct({
  symbol: TrimmedNonEmptyString,
  threadId: Schema.optional(ThreadId),
  subpath: Schema.optional(TrimmedNonEmptyString),
  maxResults: Schema.optional(PositiveInt),
});
export type CodeFindSymbolInput = typeof CodeFindSymbolInput.Type;

export const CodeStructureMatch = Schema.Struct({
  path: Schema.NonEmptyString,
  line: PositiveInt,
  kind: Schema.optionalKey(Schema.String),
  preview: Schema.String,
});
export type CodeStructureMatch = typeof CodeStructureMatch.Type;

export const CodeFindSymbolResult = Schema.Struct({
  workspaceRoot: Schema.NonEmptyString,
  symbol: TrimmedNonEmptyString,
  truncated: Schema.Boolean,
  matches: Schema.Array(CodeStructureMatch),
});
export type CodeFindSymbolResult = typeof CodeFindSymbolResult.Type;

export const CodeFindReferencesInput = Schema.Struct({
  symbol: TrimmedNonEmptyString,
  threadId: Schema.optional(ThreadId),
  subpath: Schema.optional(TrimmedNonEmptyString),
  maxResults: Schema.optional(PositiveInt),
});
export type CodeFindReferencesInput = typeof CodeFindReferencesInput.Type;

export const CodeFindReferencesResult = Schema.Struct({
  workspaceRoot: Schema.NonEmptyString,
  symbol: TrimmedNonEmptyString,
  truncated: Schema.Boolean,
  references: Schema.Array(CodeStructureMatch),
});
export type CodeFindReferencesResult = typeof CodeFindReferencesResult.Type;

export class CodeStructureFailure extends Schema.TaggedError<CodeStructureFailure>()(
  "CodeStructureFailure",
  {
    code: Schema.Literals([
      "capability_denied",
      "thread_credential_required",
      "thread_not_found",
      "project_not_found",
      "invalid_request",
      "operation_failed",
    ]),
    message: Schema.String,
  },
) {}
