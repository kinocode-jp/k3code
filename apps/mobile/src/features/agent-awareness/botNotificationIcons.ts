import type { Bot, EnvironmentId } from "@t3tools/contracts";
import { botNotificationImageTag } from "@t3tools/shared/notify";
import { isProjectFaviconFallbackUrl } from "@t3tools/shared/projectFavicon";
import { AsyncResult, Atom } from "effect/reactivity";
import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

import { projectFaviconUrlAtom } from "../../state/assets";
import { appAtomRegistry } from "../../state/atom-registry";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { environmentProjects } from "../../state/projects";
import { serverEnvironment } from "../../state/server";

interface NativeBotNotificationIconStore {
  setBotNotificationIcon?(
    environmentId: string,
    botId: string,
    imageTag: string,
    imageBase64: string,
  ): Promise<boolean> | boolean;
  removeBotNotificationIcon?(environmentId: string, botId: string): Promise<void> | void;
}

const nativeStore: NativeBotNotificationIconStore | null =
  Platform.OS === "android"
    ? requireOptionalNativeModule<NativeBotNotificationIconStore>("T3AgentNotifications")
    : Platform.OS === "ios"
      ? requireOptionalNativeModule<NativeBotNotificationIconStore>("T3NativeControls")
      : null;

const RASTER_DATA_URL_PATTERN = /^data:image\/(?:png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i;

export function extractRasterBase64FromDataUrl(url: string | null | undefined): string | null {
  if (!url || isProjectFaviconFallbackUrl(url)) return null;
  const match = RASTER_DATA_URL_PATTERN.exec(url);
  return match?.[1] ? match[1].replace(/\s+/gu, "") : null;
}

export async function cacheBotNotificationIcon(
  environmentId: string,
  botId: string,
  imageTag: string,
  imageBase64: string,
): Promise<boolean> {
  if (
    !nativeStore?.setBotNotificationIcon ||
    !environmentId ||
    !botId ||
    !imageTag ||
    !imageBase64
  ) {
    return false;
  }
  try {
    return Boolean(
      await Promise.resolve(
        nativeStore.setBotNotificationIcon(environmentId, botId, imageTag, imageBase64),
      ),
    );
  } catch {
    return false;
  }
}

export async function removeBotNotificationIcon(
  environmentId: string,
  botId: string,
): Promise<void> {
  if (!nativeStore?.removeBotNotificationIcon || !environmentId || !botId) return;
  try {
    await Promise.resolve(nativeStore.removeBotNotificationIcon(environmentId, botId));
  } catch {
    // Ignore native cleanup errors on unsupported builds.
  }
}

interface CustomBotIconTarget {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  readonly workspaceRoot: string;
  readonly faviconPath: string;
  readonly imageTag: string;
}

const botNotificationIconStateAtom = Atom.make((get) => {
  const connected = get(connectedEnvironmentIdsAtom);
  const projects = get(environmentProjects.projectsAtom);
  const projectByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );
  const customTargets: Array<CustomBotIconTarget> = [];
  const clearedKeys: Array<{
    readonly key: string;
    readonly environmentId: EnvironmentId;
    readonly botId: string;
  }> = [];
  const liveBotsByEnvironment = new Map<EnvironmentId, Set<string>>();

  for (const environmentId of connected) {
    const result = get(serverEnvironment.botsLive({ environmentId, input: {} }));
    const bots: readonly Bot[] | null = AsyncResult.getOrElse(result, () => null)?.bots ?? null;
    if (!bots) continue;
    const liveBotIds = new Set<string>();
    liveBotsByEnvironment.set(environmentId, liveBotIds);
    for (const bot of bots) {
      liveBotIds.add(bot.id);
      const project = projectByKey.get(`${environmentId}:${bot.projectId}`);
      if (!project) continue;
      const key = `${environmentId}:${bot.id}`;
      if (project.projectIcon == null && project.faviconPath != null && project.workspaceRoot) {
        customTargets.push({
          key,
          environmentId,
          botId: bot.id,
          workspaceRoot: project.workspaceRoot,
          faviconPath: project.faviconPath,
          imageTag: botNotificationImageTag(project.faviconPath),
        });
      } else {
        clearedKeys.push({ key, environmentId, botId: bot.id });
      }
    }
  }
  return { customTargets, clearedKeys, liveBotsByEnvironment };
}).pipe(Atom.withLabel("mobile:bot-notification-icon-state"));

/**
 * Mirrors user-uploaded custom bot icons into native storage (App Group on iOS, filesDir on
 * Android) keyed by revision tag so background notifications show only the current avatar.
 */
export function installBotNotificationIconSync(): () => void {
  if (!nativeStore?.setBotNotificationIcon || !nativeStore?.removeBotNotificationIcon) {
    return () => {};
  }

  const lastSynced = new Map<
    string,
    { readonly environmentId: EnvironmentId; readonly botId: string; readonly token: string }
  >();
  const activeSubscriptions = new Map<
    string,
    { readonly signature: string; readonly stop: () => void }
  >();
  let disposed = false;

  const reconcile = () => {
    const { customTargets, clearedKeys, liveBotsByEnvironment } = appAtomRegistry.get(
      botNotificationIconStateAtom,
    );
    const wanted = new Map<string, CustomBotIconTarget>();

    // Remove caches for bots confirmed deleted on a connected, successfully loaded host.
    for (const [key, synced] of lastSynced) {
      const liveIds = liveBotsByEnvironment.get(synced.environmentId);
      if (liveIds && !liveIds.has(synced.botId)) {
        lastSynced.delete(key);
        if (synced.token !== "none") {
          void removeBotNotificationIcon(synced.environmentId, synced.botId);
        }
      }
    }

    for (const entry of clearedKeys) {
      if (lastSynced.get(entry.key)?.token !== "none") {
        lastSynced.set(entry.key, {
          environmentId: entry.environmentId,
          botId: entry.botId,
          token: "none",
        });
        void removeBotNotificationIcon(entry.environmentId, entry.botId);
      }
    }

    for (const target of customTargets) {
      wanted.set(target.key, target);
      const signature = `${target.workspaceRoot}\0${target.faviconPath}`;
      const existing = activeSubscriptions.get(target.key);
      if (existing && existing.signature === signature) continue;
      existing?.stop();

      const atom = projectFaviconUrlAtom({
        environmentId: target.environmentId,
        cwd: target.workspaceRoot,
        faviconPath: target.faviconPath,
      });
      const apply = (url: string | null) => {
        if (!url) return;
        const base64 = extractRasterBase64FromDataUrl(url);
        if (!base64) {
          // Non-raster custom icons (e.g. SVG) cannot be cached natively; clear stale PNGs.
          if (lastSynced.get(target.key)?.token !== "none") {
            lastSynced.set(target.key, {
              environmentId: target.environmentId,
              botId: target.botId,
              token: "none",
            });
            void removeBotNotificationIcon(target.environmentId, target.botId);
          }
          return;
        }
        const token = `${target.imageTag}:${base64}`;
        if (lastSynced.get(target.key)?.token === token) return;
        void cacheBotNotificationIcon(
          target.environmentId,
          target.botId,
          target.imageTag,
          base64,
        ).then((saved) => {
          if (!disposed && saved) {
            lastSynced.set(target.key, {
              environmentId: target.environmentId,
              botId: target.botId,
              token,
            });
          }
        });
      };
      const stop = appAtomRegistry.subscribe(atom, apply);
      activeSubscriptions.set(target.key, { signature, stop });
      apply(appAtomRegistry.get(atom));
    }

    for (const [key, entry] of activeSubscriptions) {
      if (!wanted.has(key)) {
        entry.stop();
        activeSubscriptions.delete(key);
      }
    }
  };

  const stopMain = appAtomRegistry.subscribe(botNotificationIconStateAtom, reconcile);
  reconcile();

  return () => {
    disposed = true;
    stopMain();
    for (const entry of activeSubscriptions.values()) {
      entry.stop();
    }
    activeSubscriptions.clear();
  };
}
