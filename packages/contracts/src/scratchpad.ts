import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

const SCRATCHPAD_MAX_KEY_LENGTH = 128;
export const SCRATCHPAD_MAX_CONTENT_BYTES = 16_384;
export const SCRATCHPAD_MAX_ENTRIES_PER_SCOPE = 100;

export const ScratchpadKey = TrimmedNonEmptyString.check(
  Schema.isMaxLength(SCRATCHPAD_MAX_KEY_LENGTH),
);
export type ScratchpadKey = typeof ScratchpadKey.Type;

export const ScratchpadEntry = Schema.Struct({
  key: ScratchpadKey,
  content: Schema.String,
  updatedByThreadId: ThreadId,
  updatedAt: IsoDateTime,
});
export type ScratchpadEntry = typeof ScratchpadEntry.Type;

export const ScratchpadWriteInput = Schema.Struct({
  key: ScratchpadKey,
  content: Schema.String.check(Schema.isMaxLength(SCRATCHPAD_MAX_CONTENT_BYTES)),
  append: Schema.optional(Schema.Boolean),
  threadId: Schema.optional(ThreadId),
});
export type ScratchpadWriteInput = typeof ScratchpadWriteInput.Type;

export const ScratchpadWriteResult = Schema.Struct({
  scopeThreadId: ThreadId,
  key: ScratchpadKey,
  updatedByThreadId: ThreadId,
  updatedAt: IsoDateTime,
  sizeBytes: NonNegativeInt,
});
export type ScratchpadWriteResult = typeof ScratchpadWriteResult.Type;

export const ScratchpadReadInput = Schema.Struct({
  key: Schema.optional(ScratchpadKey),
  prefix: Schema.optional(TrimmedNonEmptyString),
  threadId: Schema.optional(ThreadId),
});
export type ScratchpadReadInput = typeof ScratchpadReadInput.Type;

export const ScratchpadReadResult = Schema.Struct({
  scopeThreadId: ThreadId,
  entries: Schema.Array(ScratchpadEntry),
});
export type ScratchpadReadResult = typeof ScratchpadReadResult.Type;

export class ScratchpadFailure extends Schema.TaggedError<ScratchpadFailure>()(
  "ScratchpadFailure",
  {
    code: Schema.Literals([
      "capability_denied",
      "thread_credential_required",
      "thread_not_found",
      "invalid_request",
      "limit_exceeded",
      "operation_failed",
    ]),
    message: Schema.String,
  },
) {}
