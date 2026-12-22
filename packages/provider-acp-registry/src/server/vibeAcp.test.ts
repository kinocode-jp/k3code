import type { AcpAdapterFlavor } from "@t3tools/provider-acp/server/adapter";
import { describe, expect, it } from "vite-plus/test";

import { extractMistralVibeElicitationForm, mistralVibeUsage } from "./vibeAcp.ts";

type ElicitationRequest = Parameters<NonNullable<AcpAdapterFlavor["extractElicitationForm"]>>[0];

const choice = (value: string) => ({ const: value, title: value });

// What the server appends to an answered question's references.
const attached = (name: string) => `Attached image "${name}": "/tmp/${name}"`;

function vibeForm(schema: Record<string, unknown>, required: ReadonlyArray<string>) {
  return extractMistralVibeElicitationForm({
    mode: "form",
    sessionId: "session-id",
    message: "User input required",
    requestedSchema: { type: "object", properties: schema, required },
  } as ElicitationRequest);
}

// Vibe's ask_user_question: every question required, choices as `oneOf`, no companion field.
const form = vibeForm(
  {
    q0: {
      type: "string",
      title: "Who gets the notice?",
      description: "Pick one, or write your own answer.",
      oneOf: [choice("Everyone"), choice("Only the two reporters"), choice("Nobody")],
    },
    q1: {
      type: "string",
      title: "Send it from which address?",
      description: "Pick one.",
      oneOf: [choice("Operations"), choice("Support")],
    },
  },
  ["q0", "q1"],
);

// A multi-select arrives as array items without a `type`, titled by `anyOf`.
const multiForm = vibeForm(
  {
    q0: {
      type: "array",
      title: "Which files?",
      description: "Pick any.",
      items: { anyOf: [choice("a.ts"), choice("b.ts")] },
    },
  },
  ["q0"],
);

describe("mistralVibeUsage", () => {
  const checkedAt = "2026-12-22T00:00:00.000Z";

  it("reads the monthly allowance and keeps pay-as-you-go accounts apart", () => {
    const account = (paygEnabled: boolean) =>
      mistralVibeUsage(
        {
          plan: { title: "Pro" },
          budget: { usagePercentage: 111.5, resetAt: "2027-01-01T00:00:00Z", paygEnabled },
        },
        checkedAt,
      );
    expect(account(false)).toEqual({
      planLabel: "Pro",
      limits: {
        checkedAt,
        windows: [
          {
            id: "vibe_monthly",
            kind: "monthly",
            label: "Monthly",
            usedPercent: 100,
            resetsAt: "2027-01-01T00:00:00.000Z",
            windowDurationMins: 31 * 24 * 60,
          },
        ],
      },
    });
    expect(account(true)?.limits.windows[0]?.id).toBe("vibe_monthly_payg");
    expect(mistralVibeUsage({ budget: null }, checkedAt)).toBeUndefined();
  });
});

describe("extractMistralVibeElicitationForm", () => {
  it("offers a typed answer beside each single choice", () => {
    expect(form?.questions.map(({ id, allowCustomAnswer }) => ({ id, allowCustomAnswer }))).toEqual(
      [
        { id: "q0", allowCustomAnswer: undefined },
        { id: "q1", allowCustomAnswer: undefined },
      ],
    );
  });

  it("sends a chosen option and typed text as the field value", () => {
    expect(form?.respond({ q0: "Everyone", q1: "Support" })).toEqual({
      action: "accept",
      content: { q0: "Everyone", q1: "Support" },
    });
    expect(form?.respond({ q0: "Everyone except the two reporters", q1: "Support" })).toEqual({
      action: "accept",
      content: { q0: "Everyone except the two reporters", q1: "Support" },
    });
  });

  // Mobile keeps a choice beside typed text as one "choice\ntext" answer; Vibe reads it as "Other".
  it("keeps a choice made beside typed text in one answer", () => {
    expect(form?.respond({ q0: "Everyone\nonly after the review", q1: "Support" })).toEqual({
      action: "accept",
      content: { q0: "Everyone\nonly after the review", q1: "Support" },
    });
  });

  it("cancels when a required question is left blank", () => {
    expect(form?.respond({ q0: "   ", q1: "Support" })).toEqual({ action: "cancel" });
    expect(form?.respond({ q0: "Everyone" })).toEqual({ action: "cancel" });
  });

  it("adds a typed answer to a multi-select question", () => {
    expect(multiForm?.questions[0]).toMatchObject({
      allowCustomAnswer: true,
      required: true,
      multiSelect: true,
    });
    expect(multiForm?.respond({ q0: ["a.ts", "b.ts"] })).toEqual({
      action: "accept",
      content: { q0: ["a.ts", "b.ts"] },
    });
    expect(multiForm?.respond({ q0: "c.ts" })).toEqual({
      action: "accept",
      content: { q0: ["c.ts"] },
    });
    expect(
      multiForm?.respond(
        { q0: "a.ts, b.ts\nc.ts" },
        { q0: { answer: ["a.ts", "b.ts"], note: "c.ts" } },
      ),
    ).toEqual({ action: "accept", content: { q0: ["a.ts", "b.ts", "c.ts"] } });
  });

  it("keeps attachments beside the choices of a multi-select question", () => {
    expect(multiForm?.respond({ q0: ["a.ts", attached("shot.png")] })).toEqual({
      action: "accept",
      content: { q0: ["a.ts", attached("shot.png")] },
    });
    expect(
      multiForm?.respond(
        { q0: `a.ts\nwhy not b.ts\n\n${attached("shot.png")}` },
        { q0: { answer: ["a.ts"], note: "why not b.ts" } },
      ),
    ).toEqual({
      action: "accept",
      content: { q0: ["a.ts", `why not b.ts\n\n${attached("shot.png")}`] },
    });
    expect(multiForm?.respond({ q0: attached("shot.png") })).toEqual({
      action: "accept",
      content: { q0: [attached("shot.png")] },
    });
  });

  it("drops repeats and blanks from a multi-select answer", () => {
    expect(
      multiForm?.respond(
        { q0: "a.ts, b.ts\na.ts" },
        { q0: { answer: ["a.ts", "b.ts"], note: " " } },
      ),
    ).toEqual({ action: "accept", content: { q0: ["a.ts", "b.ts"] } });
  });

  it("cancels a required multi-select left unanswered", () => {
    expect(multiForm?.respond({})).toEqual({ action: "cancel" });
    expect(multiForm?.respond({ q0: [] })).toEqual({ action: "cancel" });
    expect(multiForm?.respond({ q0: "   " })).toEqual({ action: "cancel" });
  });

  it("omits an optional multi-select left empty", () => {
    const optional = vibeForm(
      {
        q0: {
          type: "array",
          title: "Which files?",
          description: "Pick any.",
          items: { anyOf: [choice("a.ts")] },
        },
      },
      [],
    );
    expect(optional?.respond({ q0: [] })).toEqual({ action: "accept", content: {} });
  });

  it("keeps choices whose values contain a separator apart", () => {
    const separator = vibeForm(
      {
        q0: {
          type: "array",
          title: "Which columns?",
          description: "Pick any.",
          items: { anyOf: [choice("a"), choice("b"), choice("a, b")] },
        },
      },
      ["q0"],
    );
    expect(
      separator?.respond(
        { q0: "a, b, a, b\nmemo" },
        { q0: { answer: ["a", "b", "a, b"], note: "memo" } },
      ),
    ).toEqual({ action: "accept", content: { q0: ["a", "b", "a, b", "memo"] } });
  });

  it("keeps several attachments as one reference block", () => {
    const block = `${attached("one.png")}\n${attached("two.png")}`;
    expect(multiForm?.respond({ q0: ["b.ts", block] })).toEqual({
      action: "accept",
      content: { q0: ["b.ts", block] },
    });
  });

  // The stand-in choice given to the generic builder must not answer another required question.
  it("still cancels a form with another required question unanswered", () => {
    const mixed = vibeForm(
      {
        q0: {
          type: "array",
          title: "Which files?",
          description: "Pick any.",
          items: { anyOf: [choice("a.ts"), choice("b.ts")] },
        },
        q1: {
          type: "string",
          title: "Send now?",
          description: "Pick one.",
          oneOf: [choice("Yes"), choice("No")],
        },
      },
      ["q0", "q1"],
    );
    expect(mixed?.respond({ q0: ["a.ts", "b.ts"] })).toEqual({ action: "cancel" });
    expect(mixed?.respond({ q0: ["a.ts", "b.ts"], q1: "No" })).toEqual({
      action: "accept",
      content: { q0: ["a.ts", "b.ts"], q1: "No" },
    });
  });

  // Vibe sends no minItems today; a form that requires two must still accept two.
  it("answers a form that requires two or more selections", () => {
    const atLeastTwo = vibeForm(
      {
        q0: {
          type: "array",
          title: "Which files?",
          description: "Pick two.",
          items: { anyOf: [choice("a.ts"), choice("b.ts")] },
          minItems: 2,
        },
      },
      ["q0"],
    );
    expect(atLeastTwo?.respond({ q0: ["a.ts", "b.ts"] })).toEqual({
      action: "accept",
      content: { q0: ["a.ts", "b.ts"] },
    });
  });
});
