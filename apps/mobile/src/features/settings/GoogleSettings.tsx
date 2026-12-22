import {
  antigravityDriver as antigravity,
  createAntigravityAccount,
  nextAntigravityName,
} from "@t3tools/client-runtime/antigravity-accounts";
import { uuidv4 } from "../../lib/uuid";
import {
  colabLocation,
  colabRequest,
  matchesColabTransport,
  type ColabLocation,
} from "@t3tools/client-runtime/colab-storage";
import { geminiChatMutation, geminiDriver, geminiId } from "@t3tools/client-runtime/gemini-chat";
import { ProviderAccount } from "./SettingsProviderAccountsRouteScreen";
import { useSeenHighlight } from "./useSeenHighlight";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  AuthProvidersManageScope,
  AuthFilesystemReadScope,
  ProviderInstanceId,
  isManagedDriverAllowed,
  isManagedSettingPath,
  type GoogleWorkspaceService,
  type GoogleWorkspaceResult,
  type GoogleWorkspaceOperation,
  type GoogleUsageRequest,
  type GoogleUsageResult,
  type ColabDashboard,
  type ColabRequest,
} from "@t3tools/contracts";
import { Linking, View } from "react-native";
import { useGT } from "gt-react-native";
import { Fragment, useEffect, useRef, useState } from "react";
import { AsyncResult } from "effect/reactivity";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListChoiceRow as Choice } from "../../components/ui/ListChoiceRow";
import { filesystemEnvironment } from "../../state/filesystem";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useNowMinuteMs } from "../../lib/clock";
import { AccountLimits } from "../usage/UsageLimitsSection";
import { openSettingsForHost } from "./settings-navigation";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import type { SettingsTarget } from "./settings-environment-filter";

type Balances = Extract<GoogleUsageResult, { kind: "balances" }>;

type Services = Extract<GoogleUsageResult, { kind: "services" }>["services"];

export function GoogleSettings({ targets }: { readonly targets: readonly SettingsTarget[] }) {
  useSeenHighlight("google");
  const gt = useGT();
  const [id, select] = useState(targets[0]?.environmentId);
  const target = targets.find((t) => t.environmentId === id);
  return (
    <>
      <SettingsSection
        title={gt`Host`}
        footer={gt`Account and API actions only affect the selected host and project. Finish signing in on that host.`}
      >
        {targets.map((t, i) => (
          <Choice
            key={t.environmentId}
            label={t.label}
            description={t.displayUrl ?? t.environmentId}
            separated={i > 0}
            selected={target === t}
            onPress={() => select(t.environmentId)}
          />
        ))}
      </SettingsSection>
      {target ? (
        <GoogleHost key={target.environmentId} target={target} />
      ) : (
        <Text className="text-foreground-muted">{gt`Select a connected host.`}</Text>
      )}
    </>
  );
}

const defaultAccount = ProviderInstanceId.make("antigravity");

function AntigravityAccounts({ target }: { readonly target: SettingsTarget }) {
  const gt = useGT();
  const navigation = useNavigation();
  const now = useNowMinuteMs();
  const { environmentId, serverConfig } = target;
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canWrite = useAtomValue(
    serverEnvironment.mutateProviderInstance.permissionAtom(environmentId),
  );
  const mutate = useAtomCommand(serverEnvironment.mutateProviderInstance, { reportFailure: true });
  const [pending, setPending] = useState(false);
  if (!providers || !isManagedDriverAllowed(serverConfig.managedPolicy, antigravity)) return null;
  const accounts = providers.filter((p) => p.driver === antigravity);
  const open = () => openSettingsForHost(navigation, environmentId, "SettingsProviderAccounts");
  const current = serverConfig.settings.providerInstances[defaultAccount];
  const canEnable =
    canManage &&
    canWrite &&
    !accounts.some((p) => p.enabled) &&
    (!current || current.driver === antigravity) &&
    !isManagedSettingPath(serverConfig.managedPolicy, `providerInstances.${defaultAccount}`);
  async function enable() {
    setPending(true);
    const result = await mutate({
      environmentId,
      input: {
        patch: {},
        providerInstanceMutation: {
          operation: current ? "upsert" : "create",
          instanceId: defaultAccount,
          instance: { ...current, driver: antigravity, enabled: true },
        },
      },
    }).finally(() => setPending(false));
    if (result._tag === "Success") open();
  }
  const canAdd =
    canManage &&
    canWrite &&
    !serverConfig.managedPolicy?.lockedSettings.includes("providerInstances");
  async function add(name: string) {
    if (!canAdd || pending || !name.trim()) return;
    const mutation = createAntigravityAccount(name, uuidv4());
    if (
      isManagedSettingPath(serverConfig.managedPolicy, `providerInstances.${mutation.instanceId}`)
    )
      return;
    setPending(true);
    await mutate({
      environmentId,
      input: { patch: {}, providerInstanceMutation: mutation },
    }).finally(() => setPending(false));
  }
  if (!accounts.length && !canEnable && !canAdd) return null;
  return (
    <SettingsSection title="Antigravity">
      {canAdd && (
        <SettingsRow
          icon="person.crop.circle"
          label={gt`Add account`}
          disabled={pending}
          onPress={() =>
            Dialog.prompt({
              title: gt`Account name`,
              message: target.label,
              initialValue: nextAntigravityName(accounts),
              confirmText: gt`Add account`,
              onConfirm: (text) => void add(text),
            })
          }
        />
      )}
      {accounts.map((provider, index) => {
        const { driver, instanceId, displayName, enabled, auth, usageLimits } = provider;
        if (
          canManage &&
          enabled &&
          provider.setup?.canAuthenticate &&
          auth.status !== "authenticated"
        )
          return (
            <ProviderAccount
              key={instanceId}
              environment={target}
              provider={provider}
              divider={index > 0}
            />
          );
        const name =
          displayName &&
          !displayName.includes("@") &&
          !accounts.some(
            (other) => other.instanceId !== instanceId && other.displayName === displayName,
          )
            ? displayName
            : instanceId;
        const signedIn = enabled && auth.status === "authenticated";
        return signedIn && usageLimits ? (
          <AccountLimits
            key={instanceId}
            driver={driver}
            label={name}
            instanceLabel={auth.email || name}
            detail={undefined}
            limits={usageLimits}
            now={now}
            first={index === 0}
            dense
          />
        ) : (
          <Text key={instanceId} className="border-b border-border-subtle p-4 text-foreground">
            {name} · {!enabled ? gt`Off` : signedIn ? gt`Signed in` : gt`Not signed in`}
          </Text>
        );
      })}
      {canManage && (
        <SettingsRow
          icon="person.crop.circle"
          label={canEnable ? gt`Enable Antigravity` : gt`Manage providers`}
          disabled={pending}
          onPress={() =>
            canEnable
              ? Dialog.confirm({
                  title: gt`Enable Antigravity`,
                  message: target.label,
                  confirmText: gt`Enable`,
                  onConfirm: () => void enable(),
                })
              : open()
          }
        />
      )}
    </SettingsSection>
  );
}

const products = {
  drive: "Google Drive",
  gmail: "Gmail",
  calendar: "Google Calendar",
  docs: "Google Docs",
  sheets: "Google Sheets",
} as const;
const productIds = Object.keys(products) as GoogleWorkspaceService[];

async function uploadDriveFile(
  invokeWorkspace: (operation: GoogleWorkspaceOperation) => Promise<unknown>,
  tooLarge: string,
  failedTitle: string,
  failedMessage: string,
) {
  const { getDocumentAsync } = await import("expo-document-picker");
  const { File } = await import("expo-file-system");
  const pick = await getDocumentAsync({
    multiple: false,
    copyToCacheDirectory: true,
  });
  const asset = pick.assets?.[0];
  if (!asset) return;
  const { removeDocumentPickerCacheFiles } = await import("../../lib/composerImages");
  try {
    const file = new File(asset.uri);
    if (file.size > 1048576) {
      Dialog.alert(tooLarge);
      return;
    }
    await invokeWorkspace({
      op: "upload",
      name: asset.name,
      data: await file.base64(),
    });
  } catch {
    Dialog.alert(failedTitle, failedMessage);
  } finally {
    await removeDocumentPickerCacheFiles([asset.uri]);
  }
}

function GoogleHost({ target }: { readonly target: SettingsTarget }) {
  const gt = useGT();
  const { environmentId, serverConfig } = target;
  const hostName = [target.label, target.displayUrl ?? environmentId].join(" · ");
  const canGoogle = useAtomValue(serverEnvironment.googleUsage.permissionAtom(environmentId));
  const canWrite = useAtomValue(
    serverEnvironment.mutateProviderInstance.permissionAtom(environmentId),
  );
  const mutate = useAtomCommand(serverEnvironment.mutateProviderInstance, { reportFailure: true });
  const [showQuota, setShowQuota] = useState(false);
  const canColab = useAtomValue(serverEnvironment.colabDashboard.permissionAtom(environmentId));
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const google = useAtomCommand(serverEnvironment.googleUsage, { reportFailure: true });
  const inspect = useAtomCommand(serverEnvironment.colabDashboard, { reportFailure: true });
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: true });
  const prefs = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const auto = AsyncResult.isSuccess(prefs) && prefs.value.autoGeminiUsage === true;
  // 解除は別の操作の待ち中にも動くので、実行中の件数で数える。
  const [running, setRunning] = useState(0);
  const busy = running > 0;
  const [signIn, setSignIn] = useState<{ action: string; controller: AbortController }>();
  // 中断はホストにも伝わり、サインインの待ち受けを閉じる。
  const cancellable = <A,>(action: string, fn: (signal: AbortSignal) => Promise<A>) => {
    const controller = new AbortController();
    setSignIn({ action, controller });
    return fn(controller.signal).finally(() => setSignIn(undefined));
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ホストのサインイン待ち受けを持つ要求を、画面を離れたときに閉じる。
  useEffect(() => () => signIn?.controller.abort(), [signIn]);
  const cancelRow = (...actions: string[]) =>
    signIn && actions.includes(signIn.action) ? (
      <SettingsRow icon="xmark" label={gt`Cancel`} onPress={() => signIn.controller.abort()} />
    ) : null;
  const [workspaceAccounts, setWorkspaceAccounts] =
    useState<Extract<GoogleUsageResult, { kind: "accounts" }>>();
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const [hint, setHint] = useState("");
  const [chosenAccount, selectAccount] = useState("");
  const [share, setShare] = useState(false);
  const [services, setServices] = useState<readonly GoogleWorkspaceService[]>(["drive"]);
  const [data, showData] = useState<GoogleWorkspaceResult>();
  const [lastOp, setLastOp] = useState<GoogleWorkspaceOperation>();
  const workspaceAccount =
    workspaceAccounts?.accounts.find((a) => a.id === chosenAccount) ??
    workspaceAccounts?.accounts[0];
  const [gemini, setGemini] = useState<Balances>();
  const [geminiStatus, setGeminiStatus] =
    useState<Extract<GoogleUsageResult, { kind: "geminiStatus" }>>();
  const [credits, setCredits] = useState<Balances>();
  const [dashboard, setDashboard] = useState<ColabDashboard>();
  const [projects, setProjects] = useState<readonly string[]>([]);
  const [project, select] = useState("");
  const [enabled, setEnabled] = useState<Services>();
  const [catalog, setCatalog] = useState<Services>();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(20);
  const config = serverConfig.settings.mcpServers["colab-gpu"];
  const choose = (id: string) => {
    if (project === id) return;
    select(id);
    setEnabled(undefined);
    setCatalog(undefined);
    setCredits(undefined);
    setQuery("");
    setLimit(20);
  };
  const messages = {
    auth: gt`Sign in on the host to retrieve usage.`,
    permission: gt`Your Google account needs permission for this project or billing account.`,
    billing: gt`No active billing account was found for this project.`,
    browser: gt`Install Chrome or Edge on the host and close any other billing sign-in window.`,
    unavailable: gt`No verified balance was returned. Sign in again or retry later.`,
    missing: gt`Google sign-in is unavailable on this host. Update K3 Code or contact the host administrator.`,
    invalid: gt`Google sign-in is unavailable on this host. Update K3 Code or contact the host administrator.`,
    failed: gt`Request failed. Refresh the list and check permissions and dependent services.`,
    busy: gt`A billing check is already running on this host.`,
  };
  const run = async (input: GoogleUsageRequest): Promise<GoogleUsageResult | undefined> => {
    const refreshing = input.action === "connectGemini" || input.action === "forgetGemini";
    // サインイン待ちの間は、接続解除の行を残すために状態を消さない。
    if (input.action === "forgetGemini") setGeminiStatus(undefined);
    const waits = ["connectWorkspace", "connectCredits", "login"].includes(input.action);
    const result = waits
      ? await cancellable(input.action, (signal) => google({ environmentId, input }, { signal }))
      : await google({ environmentId, input });
    if (refreshing) await run({ action: "geminiStatus" });
    if (result._tag !== "Success") return;
    const data = result.value;
    switch (data.kind) {
      case "accounts":
        setWorkspaceAccounts(data);
        showData(undefined);
        if (input.action !== "accounts") {
          selectAccount(data.accounts[0]?.id ?? "");
          setShare(false);
          setHint("");
        }
        break;
      case "workspace":
        showData(data);
        if (input.action === "workspace") setLastOp(input.operation);
        break;
      case "geminiStatus":
        setGeminiStatus(data);
        break;
      case "balances":
        if (input.action === "gemini" || input.action === "connectGemini") setGemini(data);
        else setCredits(data);
        break;
      case "projects":
        setProjects(data.projects);
        choose(data.projects.includes(project) ? project : data.current || data.projects[0] || "");
        break;
      case "services":
        if (input.action === "catalog") setCatalog(data.services);
        else setEnabled(data.services);
        break;
      case "error":
        if (input.action === "gemini" || input.action === "connectGemini") setGemini(undefined);
        if (input.action === "credits" || input.action === "connectCredits") setCredits(undefined);
        if (input.action === "services") setEnabled(undefined);
        if (input.action === "projects" || input.action === "login") {
          setProjects([]);
          choose("");
        }
        Dialog.alert(gt`Google request failed`, messages[data.reason]);
        break;
      case "done":
        if (input.action === "disconnect") setCredits(undefined);
        if (input.action === "forgetGemini") {
          setGemini(undefined);
        }
        if (input.action === "enable" || input.action === "disable")
          await run({ action: "services", project });
        if (input.action === "login") await run({ action: "projects" });
        if (input.action === "connectGemini") await run({ action: "gemini" });
        if (input.action === "connectCredits") await run({ action: "credits", project });
    }
    return data;
  };
  const locations = [
    { id: "auto", label: gt`Automatic` },
    { id: "folder", label: gt`Custom folder` },
    { id: "drive", label: gt`Google Drive` },
    { id: "upload", label: gt`Drive API` },
  ] as const;
  const savedLocation = colabLocation(config);
  const [draft, setDraft] = useState<ColabLocation>();
  const location = draft ?? savedLocation;
  const canBrowse = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const drives = useEnvironmentQuery(
    canBrowse && location.mode === "drive"
      ? filesystemEnvironment.browse({
          environmentId,
          input: { partialPath: "~/", cloudFoldersOnly: true },
        })
      : null,
  );
  const driveFolders = drives.data?.cloudFolders?.filter((f) => f.provider === "Google Drive");

  const changed =
    location.mode !== savedLocation.mode || location.directory.trim() !== savedLocation.directory;
  const direct = location.mode === "upload";
  const invalid =
    location.mode !== "auto" &&
    (!location.directory.trim() ||
      (direct && (location.directory.length > 120 || /[\\/]/.test(location.directory))));
  const folderLabel = direct ? gt`Drive folder name` : gt`Absolute folder path on the host`;
  const transfer = {
    saved: gt`Saved to Drive`,
    sending: gt`Uploading to Drive`,
    failed: gt`Drive upload failed`,
  };
  const storageHint = direct
    ? gt`After setup, connect Google Drive on the host. Only output files are uploaded. Local copies are kept.`
    : location.mode === "drive"
      ? gt`Choose an existing Google Drive folder synced on the host. Code, logs and files will sync.`
      : gt`Changing the folder leaves previous jobs and files in place.`;
  const canStore =
    useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId)) && canManage;
  const colab = async (input: ColabRequest, setup = false, storing = false) => {
    const request = {
      environmentId,
      input: colabRequest(input, setup || storing ? location : savedLocation),
    };
    const reply =
      input.action === "login" || input.action === "connectDrive"
        ? await cancellable(input.action === "login" ? "colabLogin" : input.action, (signal) =>
            inspect(request, { signal }),
          )
        : await inspect(request);
    if (reply._tag !== "Success") return;
    if (!storing && !setup) setDashboard(reply.value);
    if (reply.value.colabSignInError)
      Dialog.alert(
        gt`Google request failed`,
        reply.value.colabSignInError === "missing" ? messages.missing : messages.failed,
      );
    else if (reply.value.status === "error")
      Dialog.alert(gt`Google request failed`, messages.failed);
    else if (reply.value.status === "signIn" && input.action === "login")
      Dialog.alert(gt`Sign in to Colab`, messages.auth);
    if (
      (setup || storing) &&
      reply.value.status !== "error" &&
      (!config || matchesColabTransport(config.transport, reply.value.transport, true))
    ) {
      const saved = await update({
        environmentId,
        input: {
          patch: {
            mcpServers: {
              "colab-gpu": {
                ...config,
                enabled: setup || config?.enabled === true,
                transport: reply.value.transport,
              },
            },
          },
        },
      });
      if (saved._tag === "Success") {
        setDraft(undefined);
        setDashboard(reply.value);
      }
    }
  };
  const execute = async (fn: () => Promise<unknown>) => {
    setRunning((n) => n + 1);
    await Promise.resolve()
      .then(fn)
      .finally(() => setRunning((n) => n - 1));
  };
  const invokeWorkspace = (operation: GoogleWorkspaceOperation) =>
    run({ action: "workspace", account: workspaceAccount?.id ?? "", operation });
  const initial = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Refresh on opening a linked host, once permissions arrive.
  useEffect(() => {
    if (initial.current || !canGoogle || busy) return;
    initial.current = true;
    void execute(async () => {
      await run({ action: "accounts" });
      const status = await run({ action: "geminiStatus" });
      // 専用クライアントがないホストで残量を問い合わせると、開くたびにエラーの通知が出る。
      if (auto && status?.kind === "geminiStatus" && status.configured)
        await run({ action: "gemini" });
    });
  }, [auto, canGoogle, busy, execute, run]);
  const row = (
    label: string,
    fn: () => Promise<unknown>,
    message?: string,
    disabled = false,
    waiting = busy,
  ) => (
    <SettingsRow
      icon="gearshape"
      label={label}
      disabled={waiting || disabled}
      onPress={() =>
        message
          ? Dialog.confirm({
              title: label,
              message: hostName + "\n" + message,
              confirmText: gt`Continue`,
              onConfirm: () => void execute(fn),
            })
          : void execute(fn)
      }
    />
  );
  const balances = (data?: Balances) =>
    data ? (
      <Text className="p-4 text-foreground">
        {[
          data.account,
          ...data.rows.map((b) =>
            [b.label, b.remaining, b.scope, b.until, b.status].filter(Boolean).join(" · "),
          ),
        ].join("\n")}
      </Text>
    ) : null;
  const active = new Set(enabled?.map((s) => s.name));
  const list = (catalog ?? enabled ?? []).filter((s) =>
    (s.name + " " + s.title).toLowerCase().includes(query.toLowerCase()),
  );
  const phases = {
    running: gt`Running`,
    done: gt`Done`,
    failed: gt`Failed`,
    cancelled: gt`Cancelled`,
    stopping: gt`Stopping…`,
    unknown: gt`Unknown`,
  };
  const canConfigureChat =
    canManage &&
    canWrite &&
    isManagedDriverAllowed(serverConfig.managedPolicy, geminiDriver) &&
    !isManagedSettingPath(serverConfig.managedPolicy, `providerInstances.${geminiId}`);
  const configureChat = async (enabled: boolean) => {
    const mutation = geminiChatMutation(serverConfig.settings.providerInstances, enabled);
    if (!canConfigureChat || (enabled && !mutation)) return;
    const result = await google({
      environmentId,
      input: { action: enabled ? "connectGeminiChat" : "forgetGeminiChat" },
    });
    if (result._tag !== "Success") return;
    if (result.value.kind === "error") {
      Dialog.alert(gt`Google request failed`, messages[result.value.reason]);
      return;
    }
    if (result.value.kind !== "done") return;
    if (mutation) {
      const saved = await mutate({
        environmentId,
        input: { patch: {}, providerInstanceMutation: mutation },
      });
      if (saved._tag === "Success" && enabled)
        Dialog.alert(gt`Select Gemini Web in the chat model picker.`);
    }
    await run({ action: "geminiStatus" });
  };
  const account = dashboard?.account;
  return (
    <>
      <AntigravityAccounts target={target} />
      <SettingsSection title={gt`Kinocode`}>
        {row(gt`Google accounts`, () =>
          Linking.openURL("https://kinocode.jp/api/auth/google/manage"),
        )}
        {row(gt`Cloud credits`, () => Linking.openURL("https://console.cloud.google.com/billing"))}
      </SettingsSection>
      {canGoogle ? (
        <SettingsSection title={gt`Google accounts`}>
          {row(gt`Refresh`, () => run({ action: "accounts" }))}
          {workspaceAccounts && !workspaceAccounts.configured ? (
            <Text className="p-4 text-foreground-muted">{gt`Google sign-in is unavailable on this host. Update K3 Code or contact the host administrator.`}</Text>
          ) : null}
          {workspaceAccounts?.accounts.map((a) => (
            <Choice
              key={a.id}
              label={a.email}
              description={a.services.map((s) => products[s]).join(" · ")}
              selected={workspaceAccount === a}
              onPress={() => {
                if (!busy) {
                  selectAccount(a.id);
                  showData(undefined);
                  setServices(a.services);
                  setShare(a.agent);
                  setHint(a.email);
                }
              }}
            />
          ))}
          {hint ? (
            <Choice
              label={hint}
              selected
              onPress={() => {
                setHint("");
                setShare(false);
              }}
            />
          ) : null}
          {workspaceAccounts?.configured ? (
            <>
              {providers
                ?.filter(
                  (p) =>
                    p.driver === "antigravity" &&
                    p.enabled &&
                    p.auth.status === "authenticated" &&
                    p.auth.email,
                )
                .map((p) => (
                  <Choice
                    key={p.instanceId}
                    label={
                      gt`Use Antigravity account` +
                      " · " +
                      (p.displayName &&
                      !p.displayName.includes("@") &&
                      !providers.some(
                        (other) =>
                          other.instanceId !== p.instanceId && other.displayName === p.displayName,
                      )
                        ? p.displayName
                        : p.instanceId)
                    }
                    selected={hint === p.auth.email}
                    onPress={() => {
                      setShare(false);
                      setHint(hint === p.auth.email ? "" : (p.auth.email ?? ""));
                    }}
                  />
                ))}
              {productIds.map((s) => (
                <SettingsSwitchRow
                  key={s}
                  label={products[s]}
                  icon="gearshape"
                  value={services.includes(s)}
                  disabled={busy}
                  onValueChange={(on) =>
                    setServices(on ? [...services, s] : services.filter((v) => v !== s))
                  }
                />
              ))}
              <Text className="p-4 text-foreground-muted">{gt`Drive access covers all files. Gmail is read-only. Calendar, Docs and Sheets allow edits. Sign in on the host.`}</Text>
              <SettingsSwitchRow
                icon="gearshape"
                label={gt`Allow agents on this host to read and change data in selected services`}
                value={share}
                disabled={busy}
                onValueChange={setShare}
              />
              {row(
                gt`Sign in with Google`,
                () =>
                  run({
                    action: "connectWorkspace",
                    services,
                    agent: share,
                    ...(hint ? { email: hint } : {}),
                  }),
                undefined,
                !services.length,
              )}
              {cancelRow("connectWorkspace")}
            </>
          ) : null}
          {workspaceAccount ? (
            <>
              {row(
                gt`Remove account`,
                () => run({ action: "forgetWorkspace", account: workspaceAccount.id }),
                gt`Remove this account from K3 Code on this host? This stops agent access too.`,
              )}
              {workspaceAccount.services.map((s) => (
                <SettingsRow
                  key={s}
                  icon="gearshape"
                  label={products[s]}
                  disabled={busy}
                  onPress={() =>
                    Dialog.prompt({
                      title:
                        s === "docs" || s === "sheets"
                          ? gt`Document or spreadsheet ID`
                          : gt`Search`,
                      initialValue: "",
                      confirmText: gt`Open`,
                      onConfirm: (q) =>
                        void execute(() =>
                          invokeWorkspace(
                            s === "docs" || s === "sheets"
                              ? { op: s === "docs" ? "document" : "spreadsheet", id: q.trim() }
                              : { op: s, query: q.trim() },
                          ),
                        ),
                    })
                  }
                />
              ))}
              {workspaceAccount.services.includes("drive")
                ? row(gt`Upload to Drive (up to 1 MiB)`, () =>
                    uploadDriveFile(
                      invokeWorkspace,
                      gt`File too large`,
                      gt`Google request failed`,
                      messages.failed,
                    ),
                  )
                : null}
              {workspaceAccount.services.includes("calendar") ? (
                <SettingsRow
                  icon="gearshape"
                  disabled={busy}
                  label={gt`Add event`}
                  onPress={() =>
                    Dialog.prompt({
                      title: gt`Event title`,
                      initialValue: "",
                      confirmText: gt`Continue`,
                      onConfirm: (text) =>
                        Dialog.prompt({
                          title: gt`Start` + " (YYYY-MM-DDTHH:mm)",
                          initialValue: "",
                          confirmText: gt`Continue`,
                          onConfirm: (start) =>
                            Dialog.prompt({
                              title: gt`End` + " (YYYY-MM-DDTHH:mm)",
                              initialValue: start,
                              confirmText: gt`Add event`,
                              onConfirm: (end) => {
                                if (!(Date.parse(end) > Date.parse(start)) || !text.trim()) {
                                  Dialog.alert(gt`Google request failed`, messages.failed);
                                  return;
                                }
                                void execute(() =>
                                  invokeWorkspace({
                                    op: "event",
                                    text,
                                    start: new Date(start).toISOString(),
                                    end: new Date(end).toISOString(),
                                  }),
                                );
                              },
                            }),
                        }),
                    })
                  }
                />
              ) : null}
              {data?.used ? (
                <Text className="p-4 text-foreground">
                  {"Google One · " + (Number(data.used) / 1e9).toFixed(2) + " GB"}
                </Text>
              ) : null}
              {data?.items.map((item) => (
                <Fragment key={item.id}>
                  {lastOp?.op === "document" ||
                  lastOp?.op === "spreadsheet" ||
                  lastOp?.op === "message" ? (
                    <Text selectable className="p-4 text-foreground">
                      {item.detail}
                    </Text>
                  ) : null}
                  <SettingsRow
                    key={item.id}
                    icon="gearshape"
                    disabled={busy}
                    label={item.title}
                    value={item.detail}
                    valuePosition="below"
                    onPress={() => {
                      if (lastOp?.op === "gmail") {
                        void execute(() => invokeWorkspace({ op: "message", id: item.id }));
                        return;
                      }
                      if (
                        lastOp?.op === "drive" ||
                        lastOp?.op === "document" ||
                        lastOp?.op === "spreadsheet"
                      ) {
                        const op =
                          lastOp.op === "drive"
                            ? "rename"
                            : lastOp.op === "document"
                              ? "appendDocument"
                              : "appendSheet";
                        Dialog.prompt({
                          title: op === "rename" ? gt`Rename` : gt`Append`,
                          initialValue: op === "rename" ? item.title : "",
                          confirmText: gt`Save`,
                          onConfirm: (text) => {
                            if (text)
                              void execute(() => invokeWorkspace({ op, id: item.id, text }));
                          },
                        });
                        return;
                      }
                      Dialog.alert(item.title, item.detail);
                    }}
                  />
                  {lastOp?.op === "drive"
                    ? row(
                        gt`Move to trash`,
                        () => invokeWorkspace({ op: "trash", id: item.id }),
                        gt`Move this file to the trash?` + " " + item.title,
                      )
                    : null}
                  {lastOp?.op === "calendar"
                    ? row(
                        gt`Delete event`,
                        () => invokeWorkspace({ op: "deleteEvent", id: item.id }),
                        gt`Delete this event?` + " " + item.title,
                      )
                    : null}
                </Fragment>
              ))}
              {data?.next && lastOp && "query" in lastOp
                ? row(gt`Next page`, () => invokeWorkspace({ ...lastOp, page: data.next ?? "" }))
                : null}
            </>
          ) : null}
        </SettingsSection>
      ) : null}
      {busy ? <Text className="text-foreground-muted">{gt`Loading…`}</Text> : null}
      {canColab ? (
        <SettingsSection title={gt`Colab`}>
          <View className="gap-2 p-4">
            <Text className="text-foreground">{gt`Colab storage`}</Text>
            {locations.map((o) => (
              <Button
                key={o.id}
                tone={o.id === location.mode ? "primary" : "secondary"}
                label={o.label}
                disabled={busy || !canStore}
                onPress={() =>
                  setDraft(
                    o.id === savedLocation.mode
                      ? savedLocation
                      : { mode: o.id, directory: o.id === "upload" ? "K3 Colab" : "" },
                  )
                }
              />
            ))}
            <Text className="text-sm text-foreground-muted">{storageHint}</Text>
            {location.mode === "drive" &&
              driveFolders?.map((f) => (
                <Button
                  key={f.path}
                  label={f.path}
                  tone="secondary"
                  disabled={!canStore || busy}
                  onPress={() => setDraft({ mode: "drive", directory: f.path })}
                />
              ))}
            {location.mode !== "auto" && (
              <AppTextInput
                editable={canStore && !busy}
                accessibilityLabel={folderLabel}
                placeholder={folderLabel}
                autoCapitalize="none"
                autoCorrect={false}
                value={location.directory}
                onChangeText={(directory) => setDraft({ ...location, directory })}
              />
            )}
            {dashboard && (direct || dashboard.drive === "ready") && !changed && config && (
              <>
                {dashboard?.drive === "missing" && (
                  <Text className="text-foreground-muted">{gt`Google sign-in is unavailable on this host. Update K3 Code or contact the host administrator.`}</Text>
                )}
                {(dashboard?.drive === "error" || (dashboard && !dashboard.drive)) && (
                  <Text>{gt`Google request failed`}</Text>
                )}
                <Button
                  tone="secondary"
                  disabled={busy || !canStore}
                  label={
                    dashboard?.drive === "ready" ? gt`Disconnect Drive` : gt`Sign in with Google`
                  }
                  onPress={() =>
                    void execute(() =>
                      colab({
                        action: dashboard?.drive === "ready" ? "disconnectDrive" : "connectDrive",
                      }),
                    )
                  }
                />
                {cancelRow("connectDrive")}
              </>
            )}
            {!changed && dashboard && (
              <Text selectable className="text-xs text-foreground-muted">
                {dashboard.directory}
              </Text>
            )}
            {changed && config && (
              <>
                <Button
                  label={gt`Save`}
                  tone="primary"
                  disabled={busy || invalid || !canStore}
                  onPress={() => void execute(() => colab({ action: "check" }, false, true))}
                />
                <Button
                  label={gt`Cancel`}
                  tone="secondary"
                  disabled={busy}
                  onPress={() => setDraft(undefined)}
                />
              </>
            )}
          </View>
          {account ? (
            <Text className="p-4 text-foreground">{gt`${{ balance: account.balance }} CU · ${{ rate: account.rate }} CU/h · ${{ active: account.active }} active`}</Text>
          ) : null}
          {row(gt`Refresh Colab`, () => colab({ action: "check" }))}
          {dashboard &&
            (dashboard.colabConnected
              ? row(gt`Disconnect`, () => colab({ action: "disconnectColab" }))
              : row(gt`Sign in with Google`, () => colab({ action: "login" })))}
          {cancelRow("colabLogin")}
          {!config
            ? row(
                gt`Set up Colab GPU`,
                () => colab({ action: "check" }, true),
                gt`Enable the Colab GPU server for all projects on this host?`,
                !canStore || invalid,
              )
            : null}
          {config?.transport.type === "stdio" &&
          /(?:^|[\\/])colab-gpu\.py$/.test(config.transport.args.at(-1) ?? "") ? (
            <SettingsSwitchRow
              icon="gearshape"
              label={gt`Colab GPU`}
              value={config.enabled}
              disabled={busy || !canManage}
              onValueChange={(value) =>
                void execute(() =>
                  update({
                    environmentId,
                    input: {
                      patch: { mcpServers: { "colab-gpu": { ...config, enabled: value } } },
                    },
                  }),
                )
              }
            />
          ) : null}
          {dashboard?.jobs.map((job) => (
            <Fragment key={job.id}>
              <SettingsRow
                key={job.id}
                icon="gearshape"
                label={job.gpu + " · " + phases[job.phase]}
                value={job.id}
                disabled={busy || (job.phase !== "running" && job.phase !== "unknown")}
                onPress={() =>
                  Dialog.confirm({
                    title: gt`Stop and release GPU?`,
                    message: hostName + " · " + job.id,
                    destructive: true,
                    confirmText: gt`Stop`,
                    onConfirm: () => void execute(() => colab({ action: "stop", jobId: job.id })),
                  })
                }
              />
              {job.upload && (
                <Text className="px-4 text-foreground-muted">
                  {transfer[job.upload]} {job.driveFolder}
                </Text>
              )}
              {job.upload === "failed" &&
                job.phase !== "unknown" &&
                dashboard.drive === "ready" &&
                savedLocation.mode === "upload" &&
                savedLocation.directory === job.driveFolder &&
                row(gt`Retry upload`, () => colab({ action: "retryDrive", jobId: job.id }))}
            </Fragment>
          ))}
        </SettingsSection>
      ) : null}
      {canGoogle ? (
        <>
          <SettingsSection
            title={gt`Gemini Web`}
            footer={gt`Sign in with Google on the host to let K3 Code send chat and tool results to Gemini Web. Pi runs local tools. Unofficial access may put your account at risk.`}
          >
            {!geminiStatus?.chat || !serverConfig.settings.providerInstances[geminiId]?.enabled
              ? row(
                  gt`Sign in with Google`,
                  () => configureChat(true),
                  undefined,
                  !canConfigureChat || !geminiStatus,
                )
              : null}
            {geminiStatus?.chat
              ? row(
                  gt`Disconnect Gemini Web`,
                  () => configureChat(false),
                  gt`Disconnect Gemini Web on this host?`,
                  !canConfigureChat,
                  // 残量確認のサインインは応答を最大3分待つので、解除はその間も押せるようにする。
                  false,
                )
              : null}
            {geminiStatus?.configured || geminiStatus?.signedIn ? (
              <SettingsRow
                icon="gearshape"
                label={gt`Quota and agent access`}
                onPress={() => setShowQuota(!showQuota)}
              />
            ) : null}
          </SettingsSection>
          {showQuota && (geminiStatus?.configured || geminiStatus?.signedIn) ? (
            <SettingsSection
              title={gt`Quota and agent access`}
              footer={gt`Connects directly to Google's unofficial Gemini Web endpoint from the host.`}
            >
              {geminiStatus.configured ? (
                <>
                  {balances(gemini)}
                  {row(gt`Sign in with Google`, () => {
                    const email =
                      hint ||
                      providers?.find(
                        (p) =>
                          p.driver === "antigravity" &&
                          p.enabled &&
                          p.auth.status === "authenticated" &&
                          p.auth.email,
                      )?.auth.email;
                    return run({ action: "connectGemini", ...(email ? { email } : {}) });
                  })}
                  {row(gt`Refresh usage`, () => run({ action: "gemini" }))}
                </>
              ) : null}
              {geminiStatus?.signedIn ? (
                <>
                  <SettingsSwitchRow
                    icon="gearshape"
                    label={gt`Allow agents on this host to use Gemini Web (ask, search, image generation)`}
                    value={geminiStatus.agent}
                    disabled={busy}
                    onValueChange={(value) =>
                      void execute(() =>
                        run({
                          action: "updateGeminiAccess",
                          agent: value,
                          youtube: value && geminiStatus.youtube,
                        }),
                      )
                    }
                  />
                  <SettingsSwitchRow
                    icon="gearshape"
                    label={gt`Allow YouTube video analysis (opt-in)`}
                    value={geminiStatus.agent && geminiStatus.youtube}
                    disabled={busy || !geminiStatus.agent}
                    onValueChange={(value) =>
                      void execute(() =>
                        run({
                          action: "updateGeminiAccess",
                          agent: true,
                          youtube: value,
                        }),
                      )
                    }
                  />
                </>
              ) : null}
              {row(
                gt`Remove Gemini session`,
                () => run({ action: "forgetGemini" }),
                gt`Disconnect Gemini Web on this host?`,
              )}
              {geminiStatus.configured ? (
                <SettingsSwitchRow
                  icon="clock"
                  label={gt`Refresh Gemini when opened`}
                  value={auto}
                  onValueChange={(value) => void save({ autoGeminiUsage: value })}
                />
              ) : null}
            </SettingsSection>
          ) : null}
          <SettingsSection title={gt`Google Cloud`}>
            {row(gt`Sign in to Google Cloud`, () => run({ action: "login" }))}
            {cancelRow("login")}
            {row(gt`Refresh projects`, () => run({ action: "projects" }))}
            {projects.map((id) => (
              <Choice
                key={id}
                label={id}
                selected={project === id}
                separated
                disabled={busy}
                onPress={() => choose(id)}
              />
            ))}
          </SettingsSection>
          {project ? (
            <>
              <SettingsSection
                title={gt`Cloud credits`}
                footer={gt`Check the eligible services. Credits may not cover all charges.`}
              >
                {balances(credits)}
                {row(gt`Connect billing`, () => run({ action: "connectCredits", project }))}
                {cancelRow("connectCredits")}
                {row(gt`Refresh credits`, () => run({ action: "credits", project }))}
                {row(
                  gt`Remove billing session`,
                  () => run({ action: "disconnect" }),
                  gt`Disconnect billing on this host?`,
                )}
              </SettingsSection>
              <SettingsSection title={"API · " + project}>
                {row(gt`Show enabled APIs`, () => {
                  setCatalog(undefined);
                  setQuery("");
                  return run({ action: "services", project });
                })}
                {row(gt`Load API library`, async () => {
                  await run({ action: "services", project });
                  await run({ action: "catalog", project });
                })}
                {enabled ? (
                  <SettingsRow
                    icon="gearshape"
                    label={gt`Search APIs`}
                    value={query}
                    onPress={() =>
                      Dialog.prompt({
                        title: gt`Search APIs`,
                        initialValue: query,
                        confirmText: gt`Search`,
                        onConfirm: (v) => {
                          setQuery(v.trim());
                          setLimit(20);
                        },
                      })
                    }
                  />
                ) : null}
                {enabled
                  ? list.slice(0, limit).map((service) => {
                      const on = active.has(service.name);
                      return (
                        <SettingsRow
                          key={service.name}
                          icon="gearshape"
                          label={service.title || service.name}
                          value={on ? gt`Disable API` : gt`Enable API`}
                          disabled={busy}
                          onPress={() =>
                            Dialog.confirm({
                              title: on ? gt`Disable API` : gt`Enable API`,
                              message: [
                                hostName,
                                project,
                                service.name,
                                on
                                  ? gt`Applications using this API may stop working.`
                                  : gt`Using this API may incur charges.`,
                              ].join("\n"),
                              destructive: on,
                              confirmText: gt`Apply`,
                              onConfirm: () =>
                                void execute(() =>
                                  run({
                                    action: on ? "disable" : "enable",
                                    project,
                                    service: service.name,
                                  }),
                                ),
                            })
                          }
                        />
                      );
                    })
                  : null}
                {list.length > limit ? (
                  <SettingsRow
                    icon="gearshape"
                    label={gt`Show more`}
                    onPress={() => setLimit(limit + 20)}
                  />
                ) : null}
              </SettingsSection>
            </>
          ) : null}
        </>
      ) : (
        <Text className="text-foreground-muted">{gt`Google usage is unavailable on this host.`}</Text>
      )}
    </>
  );
}
