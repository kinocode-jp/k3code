import { expect, it } from "vite-plus/test";
import { accountForSession } from "./RelayAccount.ts";

it("keeps the directory and desktop exchange private to the local administrator", () => {
  const state = {
    directory: { hosts: [], devices: [{ alias: "abcdefghijklmnop", deviceId: null }] },
    desktopCode: { code: "one-time", challenge: "challenge" },
    signedIn: true,
    accountId: "owner",
    signedInAt: 1,
    signInPending: false,
    provider: null,
    availableProviders: [],
    lastError: null,
    requireApproval: true,
    approvalOptOutAt: null,
    pendingDevice: null,
  };
  expect(accountForSession(state, true)).toBe(state);
  const remote = accountForSession(state, false);
  expect(remote.signedIn).toBe(true);
  expect(remote).not.toHaveProperty("directory");
  expect(remote).not.toHaveProperty("desktopCode");
});
