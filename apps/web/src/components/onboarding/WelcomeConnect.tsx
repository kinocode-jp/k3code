import { DEFAULT_K3_RELAY_URL, type EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";
import { useK3RelayHostActions, useK3RelayHostState } from "~/k3relay/hostApi";
import { K3RelayAccountSettings } from "../settings/K3RelayAccountSettings";
import { Button } from "../ui/button";

export function WelcomeConnect({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const { state } = useK3RelayHostState(environmentId);
  const host = useK3RelayHostActions(environmentId);
  const [busy, setBusy] = useState(false);
  const [requested, setRequested] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!state?.policyAllowed || state.relayUrl !== DEFAULT_K3_RELAY_URL) return null;
  const online = state.enabled && state.status === "connected" && state.registered;
  const enable = async () => {
    setBusy(true);
    setError(null);
    const result = await host.setEnabled(true);
    setBusy(false);
    if (result.ok) setRequested(true);
    else setError(result.error ?? gt`Could not change the relay`);
  };
  return (
    <section className="mt-6 space-y-3 rounded-2xl border border-primary/20 bg-primary/5 p-5">
      <h2 className="text-base font-semibold">
        <T>Get started with K3 Connect</T>
      </h2>
      <p className="text-sm leading-relaxed text-muted-foreground">
        <T>
          Sign in to connect your phone, set up the Kinocode API on this computer, and open a bot
          for help with K3 Code.
        </T>
      </p>
      {!state.enabled ? (
        <>
          <p className="text-xs text-muted-foreground">
            <T>
              Devices signed in to the same account can control this computer without a code. A
              compromised account or relay could give someone access.
            </T>
          </p>
          <Button disabled={busy} onClick={enable}>
            <T>Sign in and allow my Kinocode devices</T>
          </Button>
        </>
      ) : !online ? (
        <div className="flex flex-wrap items-center gap-2 text-sm" role="status">
          {state.error ? gt`Could not connect` : gt`Connecting…`}
          <Button size="xs" variant="outline" render={<Link to="/settings/access" />}>
            <T>Connection settings</T>
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {state.enabled ? (
        <K3RelayAccountSettings
          devices={state.devices}
          hostId={state.hostId}
          connectedDevices={state.connectedDevices}
          environmentId={environmentId}
          localHost
          canWrite
          online={online}
          official
          requestSignIn={requested}
          onConsumed={() => setRequested(false)}
          welcome
        />
      ) : null}
    </section>
  );
}
