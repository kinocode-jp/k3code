import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { useState, type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";

import "~/index.css";

import { render } from "../../../test/render";
import type { PendingUserInput } from "../../session-logic";
import type { ChatComposerHandle } from "./ChatComposer";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import { useChatShortcuts } from "./useChatShortcuts";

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

function panel(onToggleOption: (questionId: string, optionValue: string) => boolean) {
  return (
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
  );
}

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
])(
  "digit shortcut with focus in $focus toggles an option: $toggles",
  async ({ control, toggles }) => {
    const onToggleOption = vi.fn(() => true);
    await using screen = await render(
      <>
        {control}
        {panel(onToggleOption)}
      </>,
    );
    await expect.element(screen.getByText("Incremental")).toBeVisible();
    screen.getByLabelText("Focused").element().focus();

    await userEvent.keyboard("1");

    expect(onToggleOption.mock.calls).toEqual(toggles ? [["question", "Incremental"]] : []);
  },
);

it("picks an option with Alt+1 from the answer box while keeping bare digits typing", async () => {
  const onToggleOption = vi.fn(() => true);
  await using screen = await render(
    <>
      <button type="button" aria-label="Outside" />
      <div contentEditable data-testid="composer-editor" role="textbox" aria-label="Answer" />
      {panel(onToggleOption)}
    </>,
  );
  const optionButton = screen.getByRole("button", { name: /Incremental/ });
  await expect.element(optionButton.getByText(/^1$/)).toBeVisible();

  screen.getByLabelText("Answer").element().focus();
  await expect.element(optionButton.getByText(/^(?:⌥|Alt\+)1$/)).toBeVisible();

  await userEvent.keyboard("{Alt>}1{/Alt}");
  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(screen.getByLabelText("Answer").element().textContent).toBe("");

  await userEvent.keyboard("{Meta>}1{/Meta}{Alt>}{Shift>}1{/Shift}{/Alt}1");
  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(screen.getByLabelText("Answer").element().textContent).toBe("1");

  screen.getByLabelText("Outside").element().focus();
  await expect.element(optionButton.getByText(/^1$/)).toBeVisible();
});

it.each<{ focus: string; html: string; nested?: boolean; typed: string; toggles: boolean }>([
  {
    focus: "a file editor",
    html: '<div data-focus contenteditable="true"></div>',
    typed: "1",
    toggles: false,
  },
])(
  "digit shortcut with focus in $focus inside a shadow root toggles an option: $toggles",
  async ({ html, nested, typed, toggles }) => {
    const onToggleOption = vi.fn(() => true);
    await using screen = await render(
      <>
        <div data-testid="shadow-host" />
        {panel(onToggleOption)}
      </>,
    );
    await expect.element(screen.getByText("Incremental")).toBeVisible();
    let root = screen.getByTestId("shadow-host").element().attachShadow({ mode: "open" });
    if (nested)
      root = root.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
    root.innerHTML = html;
    const focused = root.querySelector<HTMLElement>("[data-focus]")!;
    focused.focus();

    await userEvent.keyboard("1");

    expect(onToggleOption.mock.calls).toEqual(toggles ? [["question", "Incremental"]] : []);
    expect("value" in focused ? focused.value : focused.textContent).toBe(typed);
  },
);

function PanelWithChatShortcuts({
  composerKeys,
  onToggleOption,
}: {
  composerKeys: string[];
  onToggleOption: (questionId: string, optionValue: string) => boolean;
}) {
  useChatShortcuts({
    enabled: true,
    keybindings: [],
    scriptKeybindings: [],
    getShortcutContext: () => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: false,
      isWeb: true,
      isDesktop: false,
      modelPickerOpen: false,
    }),
    threadFindActive: false,
    composerRef: {
      current: {
        insertTextAtEnd: (key: string) => {
          composerKeys.push(key);
          return true;
        },
      } as Partial<ChatComposerHandle> as ChatComposerHandle,
    },
    branchToolbarRef: { current: null },
    closeThreadFind: () => {},
    commands: {},
    fallback: () => undefined,
  });
  return (
    <>
      <div tabIndex={0} aria-label="Timeline">
        Timeline
      </div>
      {panel(onToggleOption)}
    </>
  );
}

it("lets active option digits answer the question before type-to-focus types into the composer", async () => {
  const composerKeys: string[] = [];
  const onToggleOption = vi.fn(() => true);
  await using screen = await render(
    <PanelWithChatShortcuts composerKeys={composerKeys} onToggleOption={onToggleOption} />,
  );
  await expect.element(screen.getByText("Incremental")).toBeVisible();

  await userEvent.click(screen.getByLabelText("Timeline"));
  await userEvent.keyboard("12a");

  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(composerKeys).toEqual(["2", "a"]);

  await userEvent.click(screen.getByTitle("Hide the question and its options"));
  await userEvent.click(screen.getByLabelText("Timeline"));
  await userEvent.keyboard("1");

  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(composerKeys).toEqual(["2", "a", "1"]);
});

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
          return true;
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
