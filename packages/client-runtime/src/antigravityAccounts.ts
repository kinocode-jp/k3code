import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceMutation,
  type ServerProvider,
} from "@t3tools/contracts";

export const antigravityDriver = ProviderDriverKind.make("antigravity");

export function nextAntigravityName(accounts: readonly ServerProvider[]) {
  const names = new Set(accounts.map((account) => account.displayName));
  let index = accounts.length + 1;
  while (names.has(`Antigravity ${index}`)) index++;
  return `Antigravity ${index}`;
}

export function createAntigravityAccount(name: string, uuid: string) {
  // Reusing an instance ID can reconnect a deleted account's on-disk CLI profile.
  return {
    operation: "create",
    instanceId: ProviderInstanceId.make(`antigravity_${uuid}`),
    instance: { driver: antigravityDriver, enabled: true, displayName: name.trim() },
  } satisfies ProviderInstanceMutation;
}
