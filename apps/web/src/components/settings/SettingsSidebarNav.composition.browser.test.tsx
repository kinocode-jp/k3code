import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { SettingsSidebarNav } from "./SettingsSidebarNav";
import type { SettingsSearchItem } from "./settingsSearch";
import { settingsCategories } from "./settingsCatalog";

const THEME_ITEM: SettingsSearchItem = { id: "theme", title: "Theme", to: "/settings/appearance" };
const settingsSearch = vi.hoisted((): { items: ReadonlyArray<SettingsSearchItem> } => ({
  items: [],
}));

function setup(items: ReadonlyArray<SettingsSearchItem> = [THEME_ITEM]) {
  settingsSearch.items = items;
}

vi.mock("./useAvailableSettingsSearchItems", () => ({
  useAvailableSettingsSearchItems: () => settingsSearch.items,
  useHasSecretProvidersEnvironment: () => false,
}));
vi.mock("../chat/GlobalVoiceInputIndicator", () => ({ GlobalVoiceInputIndicator: () => null }));

it("ignores composing keys in the search", async () => {
  setup();
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings/general" />
    </SidebarProvider>,
    { router: "/settings/general" },
  );
  const search = page.getByRole("combobox", { name: "Search settings" });
  await search.fill("theme");
  await expect.element(page.getByRole("option", { name: /Theme/ })).toBeVisible();

  for (const composition of [
    { key: "Enter", isComposing: true, keyCode: 13 },
    { key: "Enter", isComposing: false, keyCode: 229 },
    { key: "Escape", isComposing: true, keyCode: 27 },
    { key: "Escape", isComposing: false, keyCode: 229 },
    { key: "ArrowDown", isComposing: true, keyCode: 40 },
    { key: "ArrowUp", isComposing: true, keyCode: 38 },
  ]) {
    const event = new KeyboardEvent("keydown", { ...composition, bubbles: true, cancelable: true });
    await act(() => search.element().dispatchEvent(event));
    expect(event.defaultPrevented, JSON.stringify(composition)).toBe(false);
    expect(screen.router?.state.location.pathname).toBe("/settings/general");
    await expect.element(search).toHaveValue("theme");
  }

  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/settings/appearance"),
  );
  await expect.element(search).toHaveValue("");
});

it("keeps the query after opening a result on a wide layout and clears it when narrowed", async () => {
  const accent: SettingsSearchItem = {
    id: "theme-accent",
    title: "Theme accent",
    to: "/settings/general",
  };
  setup([THEME_ITEM, accent]);
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await page.viewport(1280, 800);
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings/general" />
    </SidebarProvider>,
    { router: "/settings/general" },
  );
  const search = page.getByRole("combobox", { name: "Search settings" });
  await search.fill("theme");

  await page.getByRole("option", { name: /^Theme\s*Colors/ }).click();
  await vi.waitFor(() => expect(screen.router?.state.location.hash).toBe("theme"));
  expect(screen.router?.state.location.pathname).toBe("/settings/appearance");
  await expect.element(search).toHaveValue("theme");

  await page.getByRole("option", { name: /Theme accent/ }).click();
  await vi.waitFor(() => expect(screen.router?.state.location.hash).toBe("theme-accent"));
  expect(screen.router?.state.location.pathname).toBe("/settings/general");
  await expect.element(search).toHaveValue("theme");

  await search.click();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
  await expect.element(page.getByRole("option", { name: /Theme accent/ })).not.toBeInTheDocument();

  let documentEscapes = 0;
  const countEscape = (event: KeyboardEvent) => {
    if (event.key === "Escape") documentEscapes += 1;
  };
  document.addEventListener("keydown", countEscape);
  using _listener = {
    [Symbol.dispose]: () => document.removeEventListener("keydown", countEscape),
  };
  await search.fill("theme");
  await userEvent.keyboard("{Tab}");
  await expect.element(page.getByRole("button", { name: "Clear settings search" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
  await expect.element(search).toHaveFocus();
  expect(documentEscapes).toBe(0);

  await search.fill("theme");
  await page.getByRole("option", { name: /Theme accent/ }).click();
  await page.viewport(640, 800);
  await expect.element(search).toHaveValue("");
  await expect.element(page.getByRole("option", { name: /Theme accent/ })).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: "Display & controls" }))
    .toBeInTheDocument();
  await page.getByRole("button", { name: "Search settings" }).click();
  await search.fill("theme");
  await expect.element(page.getByRole("option", { name: /Theme accent/ })).toBeVisible();
});

it("navigates from a section label in the compact search overlay and closes on blank space or Escape", async () => {
  setup();
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await page.viewport(640, 800);
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings/general" />
    </SidebarProvider>,
    { router: "/settings/general" },
  );
  await page.getByRole("button", { name: "Search settings" }).click();
  await expect.element(page.getByRole("combobox", { name: "Search settings" })).toHaveFocus();

  await page.getByText("AI & usage limits").click();
  await vi.waitFor(() => expect(screen.router?.state.location.hash).toBe("browse-ai"));
  await expect.element(page.getByRole("button", { name: "Search settings" })).toBeVisible();

  await page.getByRole("button", { name: "Search settings" }).click();
  await page.getByRole("button", { name: "Chat & voice" }).click();
  await expect.element(page.getByRole("button", { name: "Search settings" })).toBeVisible();

  let documentEscapes = 0;
  const countEscape = (event: KeyboardEvent) => {
    if (event.key === "Escape") documentEscapes += 1;
  };
  document.addEventListener("keydown", countEscape);
  using _listener = {
    [Symbol.dispose]: () => document.removeEventListener("keydown", countEscape),
  };
  const searchButton = page.getByRole("button", { name: "Search settings" });
  const search = page.getByRole("combobox", { name: "Search settings" });
  await searchButton.click();
  await search.fill("theme");
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
  await userEvent.keyboard("{Escape}");
  await expect.element(searchButton).toHaveFocus();
  expect(documentEscapes).toBe(0);

  await page.viewport(1280, 800);
  await search.click();
  await userEvent.keyboard("{Escape}");
  expect(documentEscapes).toBe(1);
});

function renderNav() {
  return render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings/general" />
    </SidebarProvider>,
    { router: "/settings/general" },
  );
}

it("opens search from the physical Slash and F keys on non-US layouts", async () => {
  await using _screen = await renderNav();
  const search = page.getByRole("combobox", { name: "Search settings" });

  for (const { init, opens } of [
    { init: { key: "/", code: "Digit7", shiftKey: true }, opens: true }, // German Shift+7
    { init: { key: ".", code: "Slash" }, opens: true }, // Russian Slash key
    { init: { key: "а", code: "KeyF", ctrlKey: true }, opens: true }, // Russian Ctrl+F
    { init: { key: "?", code: "Slash", shiftKey: true }, opens: false },
  ]) {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
    await act(() => document.body.dispatchEvent(event));
    expect(event.defaultPrevented, JSON.stringify(init)).toBe(opens);
    if (opens) await expect.element(search).toHaveFocus();
  }
});

it.each([1280, 390])("設定分類は幅 %i でも重複せずキーボードで移動できる", async (width) => {
  await page.viewport(width, 800);
  localStorage.removeItem("k3code.settings.seenHighlights");
  setup([
    { id: "cloud-storage", title: "Cloud storage", to: "/settings/tools" },
    { id: "colab-gpu", title: "Google One usage and credits", to: "/settings/tools" },
  ]);
  await using screen = await renderNav();
  const buttons = screen.container.querySelectorAll<HTMLButtonElement>("[data-settings-section]");
  expect(Array.from(buttons, (b) => b.dataset.settingsSection)).toEqual([
    "colab-gpu",
    "cloud-storage",
    ...settingsCategories
      .filter((c) => c.id !== "cloudStorage" && c.id !== "google")
      .map((c) => c.id),
    "changed",
  ]);
  expect(screen.container.querySelectorAll("[data-new-feature]")).toHaveLength(2);
  buttons[2]!.focus();
  await userEvent.keyboard("{ArrowDown}{Enter}");
  await vi.waitFor(() => expect(screen.router?.state.location.hash).toBe("browse-notifications"));
  await page.getByRole("button", { name: "Cloud storage" }).click();
  await vi.waitFor(() => expect(screen.router?.state.location.hash).toBe("cloud-storage"));
  expect(screen.container.querySelector('[data-new-feature="cloud-storage"]')).toBeNull();
  expect(screen.container.querySelector('[data-new-feature="colab-gpu"]')).not.toBeNull();
  await page.getByRole("button", { name: "Gemini management" }).click();
  await vi.waitFor(() => expect(screen.router?.state.location.hash).toBe("colab-gpu"));
  await vi.waitFor(() =>
    expect(JSON.parse(localStorage.getItem("k3code.settings.seenHighlights") ?? "[]")).toEqual([
      "cloud-storage",
      "colab-gpu",
    ]),
  );
  await page.getByRole("button", { name: "Changed settings" }).click();
  await vi.waitFor(() => expect(screen.router?.state.location.hash).toBe("browse-changed"));
});

it("クイックメニューを並び替え、検索から再登録して初期配置に戻せる", async () => {
  await page.viewport(1280, 800);
  setup([
    { id: "providers", title: "Providers", to: "/settings/providers" },
    THEME_ITEM,
    { id: "usage-providers", title: "Usage", to: "/settings/providers" },
  ]);
  await using screen = await renderNav();
  const order = () =>
    Array.from(
      screen.container.querySelectorAll<HTMLElement>("[data-settings-section]"),
      (button) => button.dataset.settingsSection,
    ).filter((id) => ["providers", "theme", "usage-providers"].includes(id ?? ""));
  expect(order()).toEqual(["providers", "theme"]);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Move down" }).first().click();
  expect(order()).toEqual(["theme", "providers"]);
  await page.getByRole("button", { name: "Remove from quick menu" }).last().click();
  expect(order()).toEqual(["theme"]);
  const search = page.getByRole("combobox", { name: "Search settings" });
  await search.fill("Providers");
  await page.getByRole("option", { name: /Providers/ }).click({ button: "right" });
  await search.fill("");
  expect(order()).toEqual(["theme", "providers"]);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  expect(order()).toEqual(["providers", "theme"]);
});
