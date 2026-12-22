import type {
  OrchestrationV2UserInputQuestion,
  ServerProviderUsageLimits,
  UserInputAnswerNotes,
} from "@t3tools/contracts";
import type { AcpAdapterFlavor } from "@t3tools/provider-acp/server/adapter";
import { parseElicitationForm } from "@t3tools/provider-acp/server/elicitationForm";
import {
  clampPercent,
  makeUnavailableUsageLimits,
  makeUsageLimits,
} from "@t3tools/provider-core/server/usageLimits";
import { VIBE_PAYG_WINDOW_ID } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as EffectAcpErrors from "effect-acp/errors";

const VibeAccount = Schema.Struct({
  plan: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ title: Schema.optionalKey(Schema.NullOr(Schema.String)) })),
  ),
  budget: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        usagePercentage: Schema.Number,
        resetAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
        paygEnabled: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
      }),
    ),
  ),
});
const decodeVibeAccount = Schema.decodeUnknownEffect(VibeAccount);

export interface MistralVibeUsage {
  readonly planLabel?: string;
  readonly limits: ServerProviderUsageLimits;
}

/** 月間枠のないアカウント（API の従量課金など）では undefined を返す。 */
export function mistralVibeUsage(
  account: typeof VibeAccount.Type,
  checkedAt: string,
): MistralVibeUsage | undefined {
  const { budget } = account;
  if (!budget) return undefined;
  const planLabel = account.plan?.title?.trim();
  const reset = Option.getOrUndefined(DateTime.make(budget.resetAt ?? ""));
  return {
    ...(planLabel ? { planLabel } : {}),
    limits: makeUsageLimits({
      checkedAt,
      windows: [
        {
          id: budget.paygEnabled ? VIBE_PAYG_WINDOW_ID : "vibe_monthly",
          kind: "monthly",
          label: "Monthly",
          usedPercent: clampPercent(budget.usagePercentage),
          ...(reset === undefined
            ? {}
            : {
                resetsAt: DateTime.formatIso(reset),
                windowDurationMins: Math.round(
                  (DateTime.toEpochMillis(reset) -
                    DateTime.toEpochMillis(DateTime.subtract(reset, { months: 1 }))) /
                    60_000,
                ),
              }),
        },
      ],
    }),
  };
}

export const readMistralVibeUsage = Effect.fn("readMistralVibeUsage")(function* (
  request: (method: string, payload: unknown) => Effect.Effect<unknown, EffectAcpErrors.AcpError>,
  sessionId: string,
) {
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  return yield* request("_account/read", { sessionId }).pipe(
    Effect.flatMap(decodeVibeAccount),
    Effect.timeout("10 seconds"),
    Effect.map((account) => mistralVibeUsage(account, checkedAt)),
    Effect.catch((error) =>
      Effect.succeed(
        // この拡張を持たない古い Vibe では、失敗ではなく枠なしとして扱う。
        error._tag === "AcpRequestError" && error.code === -32601
          ? undefined
          : {
              limits: makeUnavailableUsageLimits({ checkedAt, reason: "probeFailed" }),
            },
      ),
    ),
  );
});

type Question = OrchestrationV2UserInputQuestion;

function requiredIds(requestedSchema: unknown): ReadonlySet<string> {
  const required = (requestedSchema as { readonly required?: unknown } | undefined)?.required;
  return new Set(
    Array.isArray(required) ? required.filter((id): id is string => typeof id === "string") : [],
  );
}

function isStringList(value: unknown): value is ReadonlyArray<string> {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function optionValues(question: Question): ReadonlySet<string> {
  return new Set(question.options.map((option) => option.value ?? option.label.trim()));
}

/**
 * A multi-select answer mixes the choices it names with everything else - typed text and the
 * attachment references the server appends - which Vibe reads as "Other". Choices keep their
 * order; the rest follows, without blanks or repeats.
 */
function multiSelectValues(
  question: Question,
  answer: unknown,
  note: UserInputAnswerNotes[string] | undefined,
): ReadonlyArray<string> {
  const known = optionValues(question);
  const picked: string[] = [];
  const rest: string[] = [];
  const take = (entries: ReadonlyArray<unknown>) => {
    for (const entry of entries) {
      const value = typeof entry === "string" ? entry.replace(/^\n+/, "") : "";
      if (value.trim().length === 0) continue;
      const chosen = typeof entry === "string" && known.has(entry);
      (chosen ? picked : rest).push(value);
    }
  };
  if (Array.isArray(answer)) {
    take(answer);
  } else if (typeof answer === "string") {
    // A choice sent beside other text arrives as "choice, choice\ntext"; notes are the exact split.
    const noted = note !== undefined && isStringList(note.answer) ? note.answer : undefined;
    const notedPrefix = noted === undefined ? "" : `${noted.join(", ")}\n`;
    const newline = answer.indexOf("\n");
    const line = newline < 0 ? answer : answer.slice(0, newline);
    const choices = line.split(", ");
    if (noted !== undefined && answer.startsWith(notedPrefix)) {
      take(noted);
      take([answer.slice(notedPrefix.length)]);
    } else if (newline >= 0 && choices.every((entry) => known.has(entry))) {
      take(choices);
      take([answer.slice(newline + 1)]);
    } else {
      take([answer]);
    }
  } else if (note !== undefined) {
    take(Array.isArray(note.answer) ? note.answer : []);
    take([note.note]);
  }
  return [...new Set([...picked, ...rest])];
}

/**
 * Vibe's ACP form lists only the choices of each `ask_user_question`, but Vibe reads an answer
 * outside them as "Other". `allowOther` keeps single choices answerable with typed text; a
 * multi-select answer is a list, so its typed text and attachment references join that list.
 */
export const extractMistralVibeElicitationForm: NonNullable<
  AcpAdapterFlavor["extractElicitationForm"]
> = (request) => {
  if (request.mode !== "form") return undefined;
  const form = parseElicitationForm(request.requestedSchema, request.message, { allowOther: true });
  if (form === undefined) return undefined;
  const required = requiredIds(request.requestedSchema);
  // A multi-select the schema requires cannot be answered with nothing; its typed answer is a list.
  const questions: ReadonlyArray<Question> = form.questions.map((question) =>
    question.multiSelect === true
      ? {
          ...question,
          allowCustomAnswer: true,
          ...(required.has(question.id) ? { required: true } : {}),
        }
      : question,
  );
  return {
    questions,
    respond: (answers, answerNotes) => {
      const lists = new Map<string, ReadonlyArray<string>>();
      const rest: Record<string, unknown> = { ...answers };
      for (const question of questions) {
        if (question.multiSelect !== true) continue;
        const note = answerNotes?.[question.id];
        const answer = Object.hasOwn(answers, question.id) ? answers[question.id] : undefined;
        if (answer === undefined && note === undefined) continue;
        delete rest[question.id];
        const values = multiSelectValues(question, answer, note);
        if (values.length === 0) {
          if (required.has(question.id)) return { action: "cancel" };
          continue;
        }
        lists.set(question.id, values);
        // The generic builder drops values outside the choices, so the ones it knows stand in here
        // and the real list replaces them below.
        const known = optionValues(question);
        const standIn = values.filter((value) => known.has(value));
        const first = question.options[0];
        const fallback = first?.value ?? first?.label.trim();
        rest[question.id] = standIn.length > 0 ? standIn : fallback === undefined ? [] : [fallback];
      }
      const content = form.content(rest, undefined);
      if (content === undefined) return { action: "cancel" };
      for (const [id, values] of lists) content[id] = values;
      return { action: "accept", content };
    },
  };
};
