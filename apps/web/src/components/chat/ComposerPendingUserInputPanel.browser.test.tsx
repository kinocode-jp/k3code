import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { useState, type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";

import { render } from "../../../test/render";
import type { PendingUserInput } from "../../session-logic";
import { Select, SelectTrigger } from "../ui/select";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";

const threadRef = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };

const prompt: PendingUserInput = {
  requestId: RuntimeRequestId.make("question-shortcuts"),
  createdAt: "2026-10-31T00:00:00.000Z",
  dismissible: false,
  responseCapability: "live",
  questions: [
    {
      id: "question",
      header: "Rollout",
      question: "How should this ship?",
      options: [{ label: "Incremental", description: "One module at a time" }],
      multiSelect: true,
    },
  ],
};

it.each<{ focus: string; control: ReactNode; toggles: boolean }>([
  { focus: "a page button", control: <button type="button" aria-label="Focused" />, toggles: true },
  {
    focus: "a dialog",
    control: (
      <div role="dialog">
        <button type="button" aria-label="Focused" />
      </div>
    ),
    toggles: false,
  },
  {
    focus: "a popup",
    control: (
      <div data-slot="menu-popup">
        <button type="button" aria-label="Focused" />
      </div>
    ),
    toggles: false,
  },
  {
    focus: "a menu",
    control: (
      <div role="menu">
        <button type="button" role="menuitem" aria-label="Focused" />
      </div>
    ),
    toggles: false,
  },
  {
    focus: "a select",
    control: (
      <select aria-label="Focused">
        <option>One</option>
      </select>
    ),
    toggles: false,
  },
  {
    focus: "a closed select menu",
    control: (
      <Select>
        <SelectTrigger aria-label="Focused" />
      </Select>
    ),
    toggles: false,
  },
  {
    focus: "a device screen that takes the key",
    control: (
      <div
        role="application"
        aria-label="Focused"
        tabIndex={0}
        onKeyDown={(event) => event.preventDefault()}
      />
    ),
    toggles: false,
  },
])(
  "digit shortcut with focus in $focus toggles an option: $toggles",
  async ({ control, toggles }) => {
    const onToggleOption = vi.fn();
    await using screen = await render(
      <>
        {control}
        <ComposerPendingUserInputPanel
          pendingUserInputs={[prompt]}
          cwd={undefined}
          threadRef={threadRef}
          respondingRequestIds={[]}
          answers={{}}
          questionIndex={0}
          onToggleOption={onToggleOption}
          onSelectQuestionIndex={vi.fn()}
          onDismiss={vi.fn()}
        />
      </>,
    );
    await expect.element(screen.getByText("Incremental")).toBeVisible();
    screen.getByLabelText("Focused").element().focus();

    await userEvent.keyboard("1");

    expect(onToggleOption.mock.calls).toEqual(toggles ? [["question", "Incremental"]] : []);
  },
);

it("keeps single-select choices editable on the card and lets multi-question selections be reviewed and changed", async () => {
  const multiPrompt: PendingUserInput = {
    requestId: RuntimeRequestId.make("question-review"),
    createdAt: "2026-10-31T00:00:00.000Z",
    dismissible: false,
    responseCapability: "live",
    questions: [
      {
        id: "q1",
        header: "Target",
        question: "Which environment?",
        options: [
          { label: "Staging", value: "1", description: "Deploy to staging" },
          { label: "Production", value: "2", description: "Deploy to production" },
        ],
        multiSelect: false,
      },
      {
        id: "q2",
        header: "Checks",
        question: "Run checks first?",
        options: [
          { label: "Yes", value: "yes", description: "Run full suite" },
          { label: "Skip", value: "skip", description: "Deploy immediately" },
        ],
        multiSelect: false,
      },
    ],
  };

  function Harness() {
    const [questionIndex, setQuestionIndex] = useState(0);
    const [answers, setAnswers] = useState<Record<string, PendingUserInputDraftAnswer>>({});
    return (
      <ComposerPendingUserInputPanel
        pendingUserInputs={[multiPrompt]}
        cwd={undefined}
        threadRef={threadRef}
        respondingRequestIds={[]}
        answers={answers}
        questionIndex={questionIndex}
        onToggleOption={(questionId, optionValue) => {
          setAnswers((existing) => ({
            ...existing,
            [questionId]: { selectedOptionValues: [optionValue] },
          }));
        }}
        onSelectQuestionIndex={setQuestionIndex}
        onDismiss={vi.fn()}
      />
    );
  }

  await using screen = await render(<Harness />);

  // Selecting an option stays on Q1 so the user can verify or switch before moving on.
  await userEvent.click(screen.getByRole("button", { name: /Deploy to staging/ }));
  await expect
    .element(screen.getByRole("button", { name: /Deploy to staging/ }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(screen.getByText("Which environment?")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: /Deploy to production/ }));
  await expect
    .element(screen.getByRole("button", { name: /Deploy to production/ }))
    .toHaveAttribute("aria-pressed", "true");

  // Jump to Q2, pick an option, and confirm Q1's selected label stays visible in the step summary.
  await userEvent.click(screen.getByRole("button", { name: /2\..*Checks/ }));
  await expect.element(screen.getByText("Run checks first?")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /Run full suite/ }));
  await expect
    .element(screen.getByRole("button", { name: /1\..*Target.*Production/ }))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: /2\..*Checks.*Yes/ })).toBeVisible();

  // Clicking step 1 jumps back to Q1 so the user can change it before submitting.
  await userEvent.click(screen.getByRole("button", { name: /1\..*Target.*Production/ }));
  await expect.element(screen.getByText("Which environment?")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /Deploy to staging/ }));
  await expect.element(screen.getByRole("button", { name: /1\..*Target.*Staging/ })).toBeVisible();
});
