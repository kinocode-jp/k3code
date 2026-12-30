import { providerAuthText } from "@t3tools/client-runtime/contract-labels";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { T, useGT, useMessages, Var } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  isManagedSettingPath,
  resolveProviderInstanceEnabled,
  isManagedDriverAllowed,
  PROVIDER_DISPLAY_NAMES,
  type ProviderAuthResponse,
  type ServerProvider,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useRef, useState } from "react";
import { Pressable, ScrollView, TextInput, useWindowDimensions, View } from "react-native";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { MenuAction } from "@react-native-menu/menu";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { localizedProviderName } from "@t3tools/client-runtime/state/provider-instance-display";
import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import { Menu } from "../../components/ui/Menu";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { AddClaudeAccount, ClaudeAccount, useProviderInstanceMutation } from "./ClaudeAccounts";
import { CLAUDE_DRIVER } from "./claude-accounts";
import { MobileProviderFallbackSection } from "./MobileProviderFallbackSection";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";
import {
  planMobileScopedSettingsPatch,
  resolveMobileSettingsTargets,
} from "./settings-scoped-server";
import { useSettingsWriter } from "./useSettingsWriter";

function resolveFallbackValueLabel(
  scopedTargets: ReadonlyArray<ReturnType<typeof resolveMobileSettingsTargets>[number]>,
  providersByEnvironment: ReadonlyMap<string, ReadonlyArray<ServerProvider>>,
  labels: { readonly automatic: string; readonly mixed: string },
): string {
  const firstTarget = scopedTargets[0];
  if (!firstTarget) return labels.automatic;
  const first = firstTarget.settings.fallbackModelSelection;
  for (const target of scopedTargets) {
    const current = target.settings.fallbackModelSelection;
    if (
      (current?.instanceId ?? null) !== (first?.instanceId ?? null) ||
      (current?.model ?? null) !== (first?.model ?? null)
    ) {
      return labels.mixed;
    }
  }
  if (!first) return labels.automatic;
  const providerList = providersByEnvironment.get(firstTarget.environment.environmentId);
  const provider = providerList?.find((entry) => entry.instanceId === first.instanceId);
  const model = provider?.models.find((entry) => entry.slug === first.model);
  return model?.name ?? first.model;
}

export function SettingsProviderAccountsRouteScreen() {
  const gt = useGT();
  const environmentMenu = useSettingsEnvironmentMenu();
  const { selectedTargets, selectedProjectKey } = useSettingsEnvironmentFilter();
  const projectSelected = selectedProjectKey !== null;
  const permittedEnvironments = useEnvironmentsWithScope(selectedTargets, AuthProvidersManageScope);
  const writableSettingsEnvironments = useEnvironmentsWithScope(
    selectedTargets,
    AuthSettingsWriteScope,
  );
  const providersByEnvironment = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const writeSettings = useSettingsWriter();
  const writeInFlight = useRef(false);
  const queuedPatch = useRef<{
    readonly key: string;
    readonly patch: ServerSettingsPatch;
  } | null>(null);
  const [pendingFallbackWrites, setPendingFallbackWrites] = useState(0);
  const insets = useSafeAreaInsets();
  const scopedTargets = resolveMobileSettingsTargets(selectedTargets, null);
  const targetsKey = scopedTargets.map((target) => target.environment.environmentId).join("\0");
  const referenceTarget = scopedTargets[0] ?? null;
  const canWriteFallback =
    !projectSelected &&
    scopedTargets.length > 0 &&
    scopedTargets.every((target) =>
      writableSettingsEnvironments.has(target.environment.environmentId),
    );
  const fallbackValue = resolveFallbackValueLabel(scopedTargets, providersByEnvironment, {
    automatic: gt`Automatic`,
    mixed: gt`Mixed`,
  });
  const writeFallback = (patch: ServerSettingsPatch) => {
    if (!canWriteFallback) return;
    if (writeInFlight.current) {
      const queued = queuedPatch.current;
      queuedPatch.current = {
        key: targetsKey,
        patch: queued?.key === targetsKey ? { ...queued.patch, ...patch } : patch,
      };
      return;
    }
    const writes = planMobileScopedSettingsPatch(scopedTargets, false, patch);
    if (writes.length === 0) return;
    writeInFlight.current = true;
    setPendingFallbackWrites((count) => count + 1);
    void writeSettings(scopedTargets, writes).finally(() => {
      writeInFlight.current = false;
      setPendingFallbackWrites((count) => count - 1);
      const queued = queuedPatch.current;
      queuedPatch.current = null;
      if (queued?.key === targetsKey) writeFallback(queued.patch);
    });
  };
  return (
    <SettingsScreen title={gt`Providers`} menus={[environmentMenu]}>
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {selectedTargets.length === 0 ? (
          <Text className="text-foreground-muted">
            <T>Select a connected environment.</T>
          </Text>
        ) : (
          <>
            {selectedTargets.map((environment) => (
              <SettingsSection key={environment.environmentId} title={environment.label}>
                {!permittedEnvironments.has(environment.environmentId) ? (
                  <View className="gap-1 p-4">
                    <Text className="text-base text-foreground">
                      <T>Limited permissions</T>
                    </Text>
                    <Text className="text-sm text-foreground-muted">
                      {gt`This session can view ${{ environment: environment.label }}'s providers but can't change their settings.`}
                    </Text>
                  </View>
                ) : (
                  <EnvironmentProviders
                    environment={environment}
                    providers={managedProviders(environment, providersByEnvironment)}
                  />
                )}
              </SettingsSection>
            ))}
            {referenceTarget ? (
              <>
                <SettingsSection
                  title={gt`Fallback model`}
                  footer={
                    projectSelected
                      ? gt`Environment-wide setting. Select All projects to change it.`
                      : gt`Prefers another account on the same provider with the same model, then another provider with the same model, and falls back to this shared model if none is available.`
                  }
                >
                  <SettingsRow
                    icon="text.bubble"
                    label={gt`Fallback model`}
                    value={fallbackValue}
                    valuePosition="trailing"
                    target="SettingsFallbackModel"
                  />
                </SettingsSection>
                <MobileProviderFallbackSection
                  displayTargets={scopedTargets}
                  reference={referenceTarget}
                  disabled={!canWriteFallback || pendingFallbackWrites > 0}
                  write={writeFallback}
                />
              </>
            ) : null}
          </>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

export function GeminiDockSettings({
  environment,
  provider,
}: {
  environment: SettingsTarget;
  provider: ServerProvider;
}) {
  const gt = useGT();
  const { pending, error, run } = useProviderInstanceMutation(environment, "Gemini Web");
  const { instanceId, driver } = provider;
  const instance = environment.serverConfig.settings.providerInstances[instanceId] ?? { driver };
  const step = provider.geminiDockSetup;
  const guidance = {
    unsupported: gt`Select an Apple Silicon Mac with macOS 15 or later.`,
    install: gt`Install Gemini in Applications on the Mac, then check again.`,
    locked: gt`Unlock the Mac, then check again.`,
    accessibility: gt`On the Mac, open System Settings → Privacy & Security → Accessibility. Allow K3 Code and gemini-ax-helper if listed.`,
    open: gt`Open Gemini on the Mac and sign in.`,
    folder: gt`In Gemini on the Mac, sign in and add your project under Settings → Tasks → Connected folders.`,
    ready: gt`Folder access detected. Choose Gemini Task and Full access in a connected project.`,
    error: gt`Could not check Gemini Web. Restart K3 Code on the Mac and try again.`,
  };
  const hint = step
    ? guidance[step]
    : gt`Run Gemini Task on an Apple Silicon Mac. Requires the Gemini app and Full access.`;
  const { environmentId } = environment;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const refresh = useAtomCommand(serverEnvironment.refreshProviders);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  if (instance.driver !== driver) return null;
  return (
    <SettingsSection title={gt`Gemini Web`} footer={error ?? notice ?? hint}>
      <SettingsSwitchRow
        label={gt`Gemini Web`}
        subtitle={environment.label}
        disabled={
          pending ||
          (step === "unsupported" && !resolveProviderInstanceEnabled(instance)) ||
          isManagedSettingPath(
            environment.serverConfig.managedPolicy,
            `providerInstances.${instanceId}`,
          )
        }
        value={resolveProviderInstanceEnabled(instance)}
        onValueChange={(enabled) =>
          void run({ operation: "upsert", instanceId, instance: { ...instance, enabled } })
        }
      />
      {provider.enabled && provider.geminiDockFolders ? (
        <View className="gap-1 border-t border-border-subtle p-4">
          <Text className="text-foreground">{gt`Connected folders`}</Text>
          {provider.geminiDockFolders.length > 0 ? (
            provider.geminiDockFolders.map((folder) => (
              <Text key={folder} selectable textRole="footnote" className="text-foreground-muted">
                {folder}
              </Text>
            ))
          ) : (
            <Text textRole="footnote" className="text-foreground-muted">
              {gt`No connected folders`}
            </Text>
          )}
          <Text textRole="footnote" className="text-foreground-muted">
            {gt`Gemini can read and edit these folders and everything inside them. Add or remove folders in Gemini on the Mac.`}
          </Text>
        </View>
      ) : null}
      {step !== "unsupported" && (
        <SettingsActionRow
          icon="arrow.up.right"
          label={gt`Download Gemini for Mac`}
          onPress={() => {
            void tryOpenExternalUrl("https://gemini.google/desktop/").then((opened) =>
              setNotice(opened ? null : "https://gemini.google/desktop/"),
            );
          }}
        />
      )}
      {provider.enabled && step !== "unsupported" && (
        <SettingsActionRow
          icon="arrow.clockwise"
          label={gt`Check again`}
          disabled={!canRead || pending}
          loading={checking}
          onPress={() => {
            setChecking(true);
            setNotice(null);
            void refresh({ environmentId, input: { refreshModels: true } })
              .then((result) => {
                if (result._tag === "Failure" && !isAtomCommandInterrupted(result))
                  setNotice(guidance.error);
              })
              .finally(() => setChecking(false));
          }}
        />
      )}
    </SettingsSection>
  );
}

function EnvironmentProviders({
  environment,
  providers,
}: {
  readonly environment: SettingsTarget;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const accounts = providers.filter(canManageProvider);
  // Claude on an older server has no in-app sign-in; each account is its own instance on a signed-in config folder.
  const claudeAccounts = providers.filter(
    (provider) => provider.driver === CLAUDE_DRIVER && !canManageProvider(provider),
  );
  const canAddClaude = isManagedDriverAllowed(
    environment.serverConfig.managedPolicy,
    CLAUDE_DRIVER,
  );
  return (
    <>
      {accounts.map((provider, index) => (
        <ProviderAccount
          key={provider.instanceId}
          environment={environment}
          provider={provider}
          divider={index > 0}
        />
      ))}
      {accounts.length === 0 && claudeAccounts.length === 0 ? (
        <Text className="p-4 text-foreground-muted">
          <T>Configure a provider with in-app sign-in in web or desktop Settings.</T>
        </Text>
      ) : null}
      {claudeAccounts.map((provider, index) => (
        <ClaudeAccount
          key={provider.instanceId}
          environment={environment}
          provider={provider}
          divider={accounts.length + index > 0}
        />
      ))}
      {canAddClaude ? <AddClaudeAccount environment={environment} /> : null}
    </>
  );
}

/** Providers the environment's managed policy allows; the rest cannot run or sign in. */
function managedProviders(
  environment: SettingsTarget,
  providersByEnvironment: ReadonlyMap<string, ReadonlyArray<ServerProvider>>,
) {
  return (providersByEnvironment.get(environment.environmentId) ?? []).filter((provider) =>
    isManagedDriverAllowed(environment.serverConfig.managedPolicy, provider.driver),
  );
}

function canManageProvider(provider: ServerProvider) {
  return Boolean(
    provider.setup?.canAuthenticate || (provider.driver === "acpRegistry" && provider.installed),
  );
}

export function ProviderAccount({
  environment,
  provider,
  divider,
}: {
  readonly environment: SettingsTarget;
  readonly provider: ServerProvider;
  readonly divider: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const resolve = useMessages();
  const environmentId = environment.environmentId;
  const instanceId = provider.instanceId;
  const target = { environmentId, input: { instanceId } };
  const auth = useEnvironmentQuery(serverEnvironment.providerAuthState(target));
  const options = { reportFailure: false, reportDefect: false };
  const start = useAtomCommand(serverEnvironment.startProviderAuth, options);
  const respond = useAtomCommand(serverEnvironment.respondProviderAuth, options);
  const complete = useAtomCommand(serverEnvironment.completeProviderAuth, options);
  const cancel = useAtomCommand(serverEnvironment.cancelProviderAuth, options);
  const logout = useAtomCommand(serverEnvironment.logoutProviderAuth, options);
  const removeMethod = useAtomCommand(serverEnvironment.removeProviderAuthMethod, options);
  const canRemoveMethod = useAtomValue(
    serverEnvironment.removeProviderAuthMethod.permissionAtom(environmentId),
  );
  // Matches ListRowLayout: large text stacks the action below instead of squeezing the status.
  const stacked = useWindowDimensions().fontScale >= 1.5;
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState({ id: "", values: {} as Record<string, string> });
  const state = auth.data;
  const interaction = state?.interaction;
  const draftId = `${state?.flowId ?? ""}:${interaction?.id ?? ""}`;
  const values = draft.id === draftId ? draft.values : {};
  const active =
    state?.phase === "starting" || state?.phase === "waiting" || state?.phase === "verifying";
  const signedIn =
    provider.driver === "opencode"
      ? provider.auth.type === "opendesign" || state?.phase === "succeeded"
      : provider.auth.status === "authenticated" ||
        (provider.auth.status === "unknown" && state?.phase === "succeeded");
  const isDiscovering =
    provider.driver === "acpRegistry" &&
    !active &&
    !signedIn &&
    !auth.error &&
    state?.methods === undefined;
  const needsExternalSetup =
    !active &&
    !signedIn &&
    (provider.setup?.canAuthenticate === false ||
      (provider.driver === "acpRegistry" && state?.methods?.length === 0));
  const url =
    interaction?.type === "browser" || interaction?.type === "deviceCode"
      ? interaction.url
      : state?.authorizationUrl;
  const disabled = pending || auth.error !== null || isDiscovering;
  async function run(command: () => Promise<AtomCommandResult<unknown, unknown>>) {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    const result = await command();
    pendingRef.current = false;
    setPending(false);
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error
          ? (errorDisplayMessage(failure, m) ?? failure.message)
          : gt`Could not update provider sign-in.`,
      );
    }
    return false;
  }
  function send(response: ProviderAuthResponse) {
    if (!state?.flowId || !interaction) return Promise.resolve(false);
    return run(() =>
      respond({
        environmentId,
        input: { instanceId, flowId: state.flowId!, interactionId: interaction.id, response },
      }),
    );
  }
  const callbackIsCode = interaction?.type === "browser" && interaction.callbackKind === "code";
  function field(name: string, label: string, secret: boolean) {
    const oneTimeCode = name === "callback" && callbackIsCode;
    return (
      <TextInput
        accessibilityLabel={label}
        className="rounded-lg border border-border-subtle px-3 py-2 text-base text-foreground"
        placeholderTextColorClassName="accent-foreground-muted"
        placeholder={label}
        secureTextEntry={secret}
        autoComplete={oneTimeCode ? "off" : undefined}
        textContentType={oneTimeCode ? "none" : undefined}
        importantForAutofill={oneTimeCode ? "no" : undefined}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!disabled}
        maxLength={secret && interaction?.type === "terminal" ? 4_095 : 16_384}
        value={values[name] ?? ""}
        onChangeText={(value) => setDraft({ id: draftId, values: { ...values, [name]: value } })}
      />
    );
  }
  const providerName = PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver;
  const name = localizedProviderName(provider) || providerName;
  const email = signedIn && !active && provider.enabled ? provider.auth.email?.trim() : undefined;
  const methods = state?.methods ?? [];
  // The status line says why a provider that is missing or turned off can't sign in.
  const canSignIn =
    !active &&
    !needsExternalSetup &&
    provider.setup?.canAuthenticate !== false &&
    provider.enabled &&
    provider.installed;
  const signInDisabled = disabled || state === null;
  const canSignOut =
    !active && signedIn && (provider.auth.canLogout ?? provider.setup?.canAuthenticate);
  const showCallback =
    Boolean(url) && (interaction?.type === "browser" ? interaction.acceptsCallback : !interaction);
  const usesCredentials =
    provider.driver === "antigravity" &&
    (provider.auth.type === "gemini-api-key" || provider.auth.type === "agent-platform");
  const status =
    active || state?.phase === "failed" || state?.phase === "cancelled"
      ? state.message
        ? providerAuthText(state.message, resolve)
        : state.message
      : !provider.enabled
        ? gt`Turned off`
        : signedIn
          ? gt`Signed in`
          : isDiscovering
            ? gt`Discovering sign-in methods…`
            : needsExternalSetup
              ? gt`No in-app sign-in advertised. Follow the provider's docs to finish setup.`
              : !provider.installed
                ? gt`Not installed`
                : usesCredentials
                  ? gt`Connect to load models`
                  : gt`Not signed in`;
  // A provider with several sign-in methods picks one from a menu on the same control.
  const methodActions: MenuAction[] = methods.map((method) => ({
    id: `method:${method.id}`,
    title: method.name,
  }));
  const removableMethods = methods.filter((method) => method.canRemove);
  const removeActions: MenuAction[] = removableMethods.length
    ? [
        {
          id: "remove",
          title: gt`Remove incomplete connection`,
          attributes: { disabled: disabled || active || !canRemoveMethod },
          subactions: removableMethods.map((method) => ({
            id: `remove:${method.id}`,
            title: method.name,
            attributes: { destructive: true, disabled: disabled || active || !canRemoveMethod },
          })),
        },
      ]
    : [];
  function startSignIn(methodId?: string) {
    void run(() => start(methodId ? { environmentId, input: { instanceId, methodId } } : target));
  }
  function signOut() {
    Dialog.alert(
      gt`Sign out?`,
      gt`Running threads sharing this sign-in on ${{ environment: environment.label }} will stop. Thread history is kept.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        {
          text: gt`Sign out`,
          style: "destructive",
          onPress: () => {
            void run(() => logout(target));
          },
        },
      ],
    );
  }
  function onMenuAction(id: string) {
    if (id === "signOut") signOut();
    // iOS keeps a disabled submenu's children selectable, so sign-in guards here too.
    else if (signInDisabled) return;
    else if (id.startsWith("remove:")) {
      if (active || !canRemoveMethod) return;
      const methodId = id.slice("remove:".length);
      if (!removableMethods.some((method) => method.id === methodId)) return;
      void run(() => removeMethod({ environmentId, input: { instanceId, methodId } }));
    } else if (id.startsWith("method:")) startSignIn(id.slice("method:".length));
    else if (id === "change") startSignIn();
  }
  const accountActions: MenuAction[] = [
    ...removeActions,
    ...(canSignIn
      ? [
          {
            id: "change",
            title: gt`Change account`,
            image: "person.crop.circle",
            attributes: { disabled: signInDisabled },
            ...(methodActions.length > 1
              ? {
                  subactions: methodActions.map((action) => ({
                    ...action,
                    attributes: { disabled: signInDisabled },
                  })),
                }
              : {}),
          },
        ]
      : []),
    ...(canSignOut
      ? [
          {
            id: "signOut",
            title: gt`Sign out`,
            image: "rectangle.portrait.and.arrow.right",
            attributes: { destructive: true, disabled: disabled || state === null },
          },
        ]
      : []),
  ];
  const summary = (
    <View className="min-w-0 shrink grow flex-row items-center gap-3">
      <ProviderIcon provider={provider.driver} iconUrl={provider.iconUrl} size={22} />
      <ProviderAccountSummary
        key={email}
        name={name}
        status={
          name === providerName || provider.driver === "acpRegistry"
            ? status
            : [providerName, status].filter(Boolean).join(" · ")
        }
        email={email}
      />
    </View>
  );
  const trailing = pending ? (
    <View className="h-11 w-11 items-center justify-center">
      <AppActivityIndicator colorClassName="accent-icon" />
    </View>
  ) : needsExternalSetup && provider.setup?.documentationUrl ? (
    <ControlPill
      variant="pill"
      label={gt`Docs`}
      onPress={() => {
        void tryOpenExternalUrl(provider.setup!.documentationUrl!).then((opened) => {
          if (!opened) setError(gt`Could not open the provider docs.`);
        });
      }}
    />
  ) : active && state?.flowId ? (
    <ControlPill
      variant="pill"
      label={gt`Cancel`}
      accessibilityLabel={gt`Cancel ${{ provider: name }} sign-in`}
      disabled={disabled}
      onPress={() => {
        void run(() => cancel({ environmentId, input: { instanceId, flowId: state.flowId! } }));
      }}
    />
  ) : signedIn && !active && accountActions.length > 0 ? (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={gt`${{ provider: name }} account options`}
      title={name}
      actions={accountActions}
      onPressAction={({ nativeEvent }) => onMenuAction(nativeEvent.event)}
    >
      <ControlPill icon="ellipsis" accessibilityLabel={gt`${{ provider: name }} account options`} />
    </Menu>
  ) : canSignIn && !signedIn && methodActions.length > 1 && !signInDisabled ? (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={gt`Sign in to ${{ provider: name }}`}
      title={gt`Sign in with`}
      actions={[...methodActions, ...removeActions]}
      onPressAction={({ nativeEvent }) => onMenuAction(nativeEvent.event)}
    >
      <ControlPill
        variant="primary"
        label={gt`Sign in`}
        accessibilityLabel={gt`Sign in to ${{ provider: name }}`}
      />
    </Menu>
  ) : canSignIn && !signedIn ? (
    <ControlPill
      variant="primary"
      label={usesCredentials ? gt`Connect` : gt`Sign in`}
      accessibilityLabel={
        usesCredentials
          ? gt`Connect to ${{ provider: name }}`
          : gt`Sign in to ${{ provider: name }}`
      }
      disabled={signInDisabled}
      onPress={() => startSignIn()}
    />
  ) : null;
  return (
    <View className={divider ? "border-t border-border-subtle" : undefined}>
      <View
        className={
          stacked
            ? "min-h-16 items-start gap-3 px-4 py-3"
            : "min-h-16 flex-row items-center gap-3 px-4 py-3"
        }
      >
        {signedIn && !active && accountActions.length > 0 ? (
          <Menu
            actions={accountActions}
            className="min-w-0 shrink grow"
            onPressAction={({ nativeEvent }) => onMenuAction(nativeEvent.event)}
            shouldOpenOnLongPress
            title={name}
          >
            {summary}
          </Menu>
        ) : (
          summary
        )}
        {trailing}
      </View>
      {interaction?.type === "deviceCode" ||
      interaction?.type === "terminal" ||
      interaction?.type === "credentials" ||
      showCallback ||
      error ||
      auth.error ? (
        <View className="gap-2 px-4 pb-3">
          {interaction?.type === "deviceCode" ? (
            <Text selectable className="text-foreground">
              <T>
                Enter code <Var>{interaction.userCode}</Var> on the sign-in page.
              </T>
            </Text>
          ) : null}
          {interaction?.type === "terminal" ? (
            <>
              <ScrollView className="max-h-64" nestedScrollEnabled>
                <Text selectable className="font-mono text-sm text-foreground">
                  {interaction.output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")}
                </Text>
              </ScrollView>
              {field("input", gt`Terminal response`, true)}
              <SettingsActionRow
                icon="arrow.up"
                label={gt`Send response`}
                disabled={disabled}
                onPress={() => {
                  void send({ type: "terminal", data: `${values.input ?? ""}\r` }).then((sent) => {
                    if (sent) setDraft({ id: "", values: {} });
                  });
                }}
              />
            </>
          ) : null}
          {interaction?.type === "credentials" ? (
            <>
              {interaction.fields.map((entry) => (
                <View key={entry.name}>
                  {field(entry.name, providerAuthText(entry.label, resolve), entry.secret)}
                </View>
              ))}
              <SettingsActionRow
                icon="person.crop.circle"
                label={gt`Connect`}
                disabled={disabled}
                onPress={() => {
                  void send({ type: "credentials", values }).then((sent) => {
                    if (sent) setDraft({ id: "", values: {} });
                  });
                }}
              />
            </>
          ) : null}
          {showCallback ? (
            <>
              {callbackIsCode
                ? field("callback", gt`Paste the code`, true)
                : field("callback", gt`Final localhost URL`, false)}
              <SettingsActionRow
                icon="arrow.right"
                label={gt`Continue`}
                disabled={disabled || !values.callback?.trim()}
                onPress={() => {
                  if (!state?.flowId) return;
                  void run(() =>
                    complete({
                      environmentId,
                      input: { instanceId, flowId: state.flowId!, callbackUrl: values.callback! },
                    }),
                  ).then((sent) => {
                    if (sent) setDraft({ id: "", values: {} });
                  });
                }}
              />
            </>
          ) : null}
          {error || auth.error ? (
            <Text accessibilityRole="alert" className="text-danger-foreground">
              {error ?? auth.error}
            </Text>
          ) : null}
        </View>
      ) : null}
      {url ? (
        <SettingsActionRow
          icon="globe"
          label={gt`Open sign-in page`}
          disabled={disabled}
          onPress={() => {
            void (async () => {
              if (
                interaction?.type === "browser" &&
                interaction.requiresConsent &&
                !(await send({ type: "browser", action: "accept" }))
              )
                return;
              if (!(await tryOpenExternalUrl(url, "provider-auth")))
                setError(gt`Could not open the sign-in page.`);
            })().catch(() => setError(gt`Could not open the sign-in page.`));
          }}
        />
      ) : null}
    </View>
  );
}

function ProviderAccountSummary({
  name,
  status,
  email,
}: {
  readonly name: string;
  readonly status: string | null | undefined;
  readonly email: string | undefined;
}) {
  const gt = useGT();
  const [revealed, setRevealed] = useState(false);
  const content = (
    <>
      <Text textRole="body" className="text-foreground" numberOfLines={1}>
        {name}
      </Text>
      <Text accessibilityLiveRegion="polite" textRole="footnote" className="text-foreground-muted">
        {email ? `${status} · ${revealed ? email : "••••••@••••••"}` : status}
      </Text>
    </>
  );
  if (!email) {
    return (
      <View
        accessible
        accessibilityLabel={[name, status].filter(Boolean).join(", ")}
        className="min-w-0 shrink grow gap-0.5"
      >
        {content}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[name, status, revealed ? email : null].filter(Boolean).join(", ")}
      accessibilityHint={revealed ? gt`Hides the account email` : gt`Reveals the account email`}
      onPress={() => setRevealed((value) => !value)}
      className="min-w-0 shrink grow gap-0.5"
    >
      {content}
    </Pressable>
  );
}
