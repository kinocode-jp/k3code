import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthProvidersManageScope,
  type EnvironmentId,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { type FormEvent, useEffect, useRef, useState } from "react";

import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
} from "../../hooks/useSettings";
import { m as resolveMessage } from "~/i18n/messages";
import { readLocalApi } from "../../localApi";
import { readEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { toastManager } from "../ui/toast";
import {
  API_SERVICES,
  type ApiService,
  type ApiServiceBrowserAuth,
  apiServiceInstance,
  apiServiceInstanceId,
  createPkcePair,
  isAllowedApiServiceUrl,
  isValidBrowserAuthVerificationUrl,
  searchApiServices,
} from "./apiServices";

const CUSTOM_ID = "custom";
const POLL_INTERVAL_MS = 2000;
const REQUEST_TIMEOUT_MS = 10_000;
const BROWSER_AUTH_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_TRANSIENT_POLL_FAILURES = 3;

type BrowserAuthState =
  | { readonly phase: "idle" }
  | { readonly phase: "starting" }
  | { readonly phase: "waiting"; readonly verificationUrl: string }
  | { readonly phase: "error"; readonly message: string };

async function openBrowserUrl(url: string): Promise<void> {
  const api = readLocalApi();
  if (api) {
    await api.shell.openExternal(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function waitMs(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function fetchJsonWithTimeout(
  url: string,
  body: unknown,
  parentSignal: AbortSignal,
): Promise<Response> {
  const requestController = new AbortController();
  const onParentAbort = () => requestController.abort(parentSignal.reason);
  if (parentSignal.aborted) {
    requestController.abort(parentSignal.reason);
  } else {
    parentSignal.addEventListener("abort", onParentAbort, { once: true });
  }
  const timer = setTimeout(
    () => requestController.abort(new Error("Request timed out")),
    REQUEST_TIMEOUT_MS,
  );
  try {
    return await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: requestController.signal,
    });
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener("abort", onParentAbort);
  }
}

type BrowserAuthFlowResult =
  | { readonly status: "aborted" }
  | { readonly status: "approved"; readonly apiKey: string };

// Module-level (not a component/hook), so its throw-inside-try/catch control flow
// doesn't force React Compiler to skip optimizing ApiServiceDialog.
async function runBrowserAuthFlow(
  auth: ApiServiceBrowserAuth,
  controller: AbortController,
  gt: ReturnType<typeof useGT>,
  onWaiting: (verificationUrl: string) => void,
): Promise<BrowserAuthFlowResult> {
  const { codeVerifier, codeChallenge } = await createPkcePair();
  const startResponse = await fetchJsonWithTimeout(
    auth.startUrl,
    { code_challenge: codeChallenge },
    controller.signal,
  );
  if (!startResponse.ok) {
    throw new Error(gt`Could not start browser sign-in.`);
  }
  const startData = (await startResponse.json()) as {
    readonly session_id?: string;
    readonly verification_url?: string;
  };
  if (controller.signal.aborted) return { status: "aborted" };
  const sessionId = startData.session_id?.trim();
  const verificationUrl = startData.verification_url?.trim();
  if (
    !sessionId ||
    !verificationUrl ||
    !isValidBrowserAuthVerificationUrl(verificationUrl, auth.startUrl)
  ) {
    throw new Error(gt`Browser sign-in returned an invalid response.`);
  }

  onWaiting(verificationUrl);
  await openBrowserUrl(verificationUrl);
  if (controller.signal.aborted) return { status: "aborted" };

  const deadline = Date.now() + BROWSER_AUTH_TIMEOUT_MS;
  let transientFailures = 0;

  while (!controller.signal.aborted) {
    if (Date.now() >= deadline) {
      throw new Error(gt`The sign-in session expired. Please try again.`);
    }
    await waitMs(POLL_INTERVAL_MS, controller.signal);

    let pollResponse: Response;
    try {
      pollResponse = await fetchJsonWithTimeout(
        auth.pollUrl,
        { session_id: sessionId, code_verifier: codeVerifier },
        controller.signal,
      );
    } catch (error) {
      if (controller.signal.aborted) throw error;
      transientFailures += 1;
      if (transientFailures >= MAX_TRANSIENT_POLL_FAILURES) {
        throw new Error(gt`Could not complete browser sign-in.`, { cause: error });
      }
      continue;
    }

    if (pollResponse.status === 404) {
      throw new Error(gt`The sign-in session expired. Please try again.`);
    }
    if (pollResponse.status >= 500) {
      transientFailures += 1;
      if (transientFailures >= MAX_TRANSIENT_POLL_FAILURES) {
        throw new Error(gt`Could not complete browser sign-in.`);
      }
      continue;
    }
    if (!pollResponse.ok) {
      throw new Error(gt`Could not complete browser sign-in.`);
    }

    transientFailures = 0;
    const pollData = (await pollResponse.json()) as {
      readonly status?: string;
      readonly api_key?: string;
    };
    if (controller.signal.aborted) return { status: "aborted" };
    if (
      pollData.status === "approved" &&
      typeof pollData.api_key === "string" &&
      pollData.api_key.trim() !== ""
    ) {
      return { status: "approved", apiKey: pollData.api_key };
    }
  }
  return { status: "aborted" };
}

interface ApiServiceDialogProps {
  environmentId: EnvironmentId;
  environmentLabel: string;
  initialServiceId?: string;
  replaceInstanceId?: ProviderInstanceId;
  onClose: () => void;
}

export function ApiServiceDialog(props: ApiServiceDialogProps) {
  const settings = useEnvironmentSettings(props.environmentId);
  const persist = usePersistEnvironmentProviderInstanceMutation(props.environmentId);
  return (
    <ApiServiceDialogView
      {...props}
      persist={persist}
      instances={settings.providerInstances ?? {}}
      canManage={() => readEnvironmentScope(props.environmentId, AuthProvidersManageScope)}
    />
  );
}

export function ApiServiceDialogView(
  props: Omit<ApiServiceDialogProps, "environmentId"> & {
    readonly persist: ReturnType<typeof usePersistEnvironmentProviderInstanceMutation>;
    readonly instances: Readonly<Record<string, unknown>>;
    readonly canManage: () => boolean;
  },
) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ApiService | null>(() =>
    props.initialServiceId
      ? (API_SERVICES.find((entry) => entry.id === props.initialServiceId) ?? null)
      : null,
  );
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [browserAuth, setBrowserAuth] = useState<BrowserAuthState>({ phase: "idle" });
  const authAbortRef = useRef<AbortController | null>(null);
  const savingRef = useRef(false);

  const cancelBrowserAuth = () => {
    if (savingRef.current || saving) return;
    authAbortRef.current?.abort();
    authAbortRef.current = null;
    setBrowserAuth({ phase: "idle" });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the in-flight browser-auth request (an external connection held until unmount), not state this component reads.
  useEffect(() => {
    return () => {
      authAbortRef.current?.abort();
      authAbortRef.current = null;
    };
  }, []);

  const isCustom = selected?.id === CUSTOM_ID;
  const ready =
    selected !== null &&
    selected.name.trim() !== "" &&
    isAllowedApiServiceUrl(selected.baseUrl) &&
    key.trim() !== "";

  const saveKey = async (service: ApiService, rawKey: string): Promise<boolean> => {
    if (savingRef.current || saving) return false;
    if (!props.canManage()) return false;
    savingRef.current = true;
    setSaving(true);
    try {
      const updatingExisting =
        props.replaceInstanceId !== undefined &&
        props.initialServiceId === service.id &&
        Object.hasOwn(props.instances, props.replaceInstanceId);
      const result = await props.persist({
        operation: updatingExisting ? "upsert" : "create",
        instanceId: updatingExisting
          ? props.replaceInstanceId!
          : ProviderInstanceId.make(
              apiServiceInstanceId(service.id, new Set(Object.keys(props.instances))),
            ),
        instance: apiServiceInstance({
          service: { ...service, baseUrl: service.baseUrl.trim() },
          key: rawKey.trim(),
        }),
      });
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Could not add the API service`,
          description: thrownErrorMessage(error, resolveMessage) ?? gt`The settings update failed.`,
        });
        savingRef.current = false;
        setSaving(false);
        return false;
      }
      toastManager.add({ type: "success", title: gt`API service added` });
      props.onClose();
      savingRef.current = false;
      setSaving(false);
      return true;
    } catch {
      toastManager.add({
        type: "error",
        title: gt`Could not add the API service`,
        description: gt`The settings update failed.`,
      });
      savingRef.current = false;
      setSaving(false);
      return false;
    }
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || savingRef.current || saving || selected === null) return;
    cancelBrowserAuth();
    await saveKey(selected, key);
  };

  const startBrowserAuth = async () => {
    const service = selected;
    const auth = service?.browserAuth;
    if (!service || !auth || savingRef.current || saving) return;
    if (!props.canManage()) return;

    authAbortRef.current?.abort();
    const controller = new AbortController();
    authAbortRef.current = controller;
    setBrowserAuth({ phase: "starting" });

    try {
      const result = await runBrowserAuthFlow(auth, controller, gt, (verificationUrl) => {
        setBrowserAuth({ phase: "waiting", verificationUrl });
      });
      if (result.status === "aborted") return;
      authAbortRef.current = null;
      const saved = await saveKey(service, result.apiKey);
      if (!saved) {
        setBrowserAuth({ phase: "error", message: gt`Could not save the API service.` });
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      setBrowserAuth({
        phase: "error",
        message: error instanceof Error ? error.message : gt`Browser sign-in failed.`,
      });
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) {
          if (savingRef.current || saving) return;
          cancelBrowserAuth();
          props.onClose();
        }
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{gt`Add an API service`}</DialogTitle>
          <DialogDescription>
            <T>
              Models run through OpenCode on <Var>{props.environmentLabel}</Var>. The key is stored
              on that server.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form id="api-service-form" className="grid gap-4" onSubmit={(event) => void save(event)}>
            {selected === null ? (
              <div className="grid gap-2">
                <Input
                  autoFocus
                  aria-label={gt`Search services`}
                  placeholder={gt`Search services`}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                <div className="grid max-h-64 gap-1 overflow-y-auto">
                  {searchApiServices(query).map((service) => (
                    <Button key={service.id} variant="ghost" onClick={() => setSelected(service)}>
                      {service.name}
                    </Button>
                  ))}
                  <Button
                    variant="outline"
                    onClick={() => setSelected({ id: CUSTOM_ID, name: "", baseUrl: "" })}
                  >
                    <T>Other OpenAI-compatible service</T>
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {isCustom ? (
                  <div className="grid gap-1.5">
                    <Label htmlFor="api-service-name">
                      <T>Name</T>
                    </Label>
                    <Input
                      id="api-service-name"
                      value={selected.name}
                      onChange={(event) => setSelected({ ...selected, name: event.target.value })}
                    />
                  </div>
                ) : null}
                <div className="grid gap-1.5">
                  <Label htmlFor="api-service-url">
                    <T>The key is sent to</T>
                  </Label>
                  <Input
                    id="api-service-url"
                    readOnly={!isCustom}
                    placeholder="https://api.example.com/v1"
                    value={selected.baseUrl}
                    onChange={(event) => setSelected({ ...selected, baseUrl: event.target.value })}
                  />
                </div>
                {selected.browserAuth ? (
                  <div className="grid gap-2 rounded-lg border p-3">
                    <div className="text-sm font-medium">
                      <T>Sign in with your browser</T>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      <T>
                        Open <Var>{selected.name}</Var> in your browser to sign in and connect
                        automatically.
                      </T>
                    </p>
                    {browserAuth.phase === "waiting" ? (
                      <div className="grid gap-2">
                        <p className="text-xs text-muted-foreground">
                          <T>Waiting for authorization in your browser…</T>
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={saving}
                            onClick={() => {
                              void openBrowserUrl(browserAuth.verificationUrl).catch(() => {
                                authAbortRef.current?.abort();
                                authAbortRef.current = null;
                                setBrowserAuth({
                                  phase: "error",
                                  message: gt`Could not start browser sign-in.`,
                                });
                              });
                            }}
                          >
                            <T>Open browser again</T>
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            disabled={saving}
                            onClick={cancelBrowserAuth}
                          >
                            <T>Cancel sign-in</T>
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        disabled={saving || browserAuth.phase === "starting"}
                        onClick={() => void startBrowserAuth()}
                      >
                        {browserAuth.phase === "starting" ? (
                          <T>Opening browser…</T>
                        ) : (
                          <T>Sign in with browser</T>
                        )}
                      </Button>
                    )}
                    {browserAuth.phase === "error" ? (
                      <p className="text-xs text-destructive">{browserAuth.message}</p>
                    ) : null}
                  </div>
                ) : null}
                <div className="grid gap-1.5">
                  <Label htmlFor="api-service-key">
                    {selected.browserAuth ? <T>Or enter API key</T> : <T>API key</T>}
                  </Label>
                  <Input
                    id="api-service-key"
                    type="password"
                    autoComplete="off"
                    value={key}
                    onChange={(event) => setKey(event.target.value)}
                  />
                </div>
              </>
            )}
          </form>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button
            variant="outline"
            disabled={saving}
            onClick={() => {
              if (savingRef.current || saving) return;
              cancelBrowserAuth();
              if (selected === null) return props.onClose();
              setSelected(null);
              setKey("");
            }}
          >
            {selected === null ? <T>Cancel</T> : <T>Back</T>}
          </Button>
          <Button type="submit" form="api-service-form" disabled={!ready || saving}>
            <T>Add</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
