import {
  applyCommandOutputFrame,
  EMPTY_COMMAND_OUTPUT,
} from "@t3tools/client-runtime/state/command-output";
import {
  GUEST_COMMAND_OUTPUT_ROUTE,
  GUEST_ITEM_ROUTE,
  GUEST_SHARE_PARAM,
  OrchestrationV2CommandOutputFrame,
  OrchestrationV2GetTurnItemResult,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Atom } from "effect/reactivity";
import { msg } from "gt-react";

import { MarkedText, translatableMessage } from "@t3tools/client-runtime/errors";

import type { TurnItemSource } from "../chat/timelineRowContext";
import { directGuestTransport, type GuestTransport } from "./guestTransport";

/** What an expanded guest row says when it cannot read the item. */
class GuestItemReadError extends Schema.TaggedError<GuestItemReadError>()("GuestItemReadError", {
  message: Schema.String,
  i18nMessage: MarkedText,
}) {}

const decodeDetail = Schema.decodeUnknownSync(Schema.toCodecJson(OrchestrationV2GetTurnItemResult));
const decodeFrame = Schema.decodeUnknownOption(
  Schema.fromJsonString(OrchestrationV2CommandOutputFrame),
);

const itemUrl = (route: string, shareId: string, itemId: string) =>
  `${route}?${GUEST_SHARE_PARAM}=${encodeURIComponent(shareId)}&item=${encodeURIComponent(itemId)}`;

/** `item` is null when the thread no longer has the item, or the share ended. */
async function fetchGuestItemDetail(
  transport: GuestTransport,
  shareId: string,
  itemId: string,
): Promise<OrchestrationV2GetTurnItemResult> {
  const response = await transport.fetch(itemUrl(GUEST_ITEM_ROUTE, shareId, itemId));
  if (response.status === 403) return { item: null };
  if (!response.ok) throw new Error(`Guest item request failed with ${response.status}.`);
  return decodeDetail(await response.json());
}

/**
 * Expanded rows on the guest page read through the guest routes, with the page's share cookie
 * (K3 Relay では、通信の差し替え口が持つセッション)。通信ごとに別の atom を作る。
 */
export const guestTurnItemSource = (
  shareId: string,
  transport: GuestTransport = directGuestTransport,
): TurnItemSource => {
  // Keys are JSON so an item id or revision can never run into the next part.
  const detailAtom = Atom.family((key: string) => {
    const [itemId] = JSON.parse(key) as [string, string];
    return Atom.make(
      Effect.tryPromise({
        try: () => fetchGuestItemDetail(transport, shareId, itemId),
        catch: () => new GuestItemReadError(translatableMessage(msg("Could not load this item."))),
      }),
    );
  });

  /** Ends after the frame of a settled command, so the browser does not reconnect to it. */
  const commandOutputAtom = Atom.family((itemId: string) => {
    const frames = Stream.callback<OrchestrationV2CommandOutputFrame, GuestItemReadError>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const source = transport.openEvents(
            itemUrl(GUEST_COMMAND_OUTPUT_ROUTE, shareId, itemId),
            {
              onMessage: (data) => {
                const frame = decodeFrame(data);
                if (Option.isNone(frame)) return;
                Queue.offerUnsafe(queue, frame.value);
                if (!frame.value.running) {
                  source.close();
                  Queue.endUnsafe(queue);
                }
              },
              // A non-200 response closes the source for good: the share ended or the item is gone.
              onError: (closed) => {
                if (closed) {
                  Queue.failCauseUnsafe(
                    queue,
                    Cause.fail(
                      new GuestItemReadError(
                        translatableMessage(msg("Output is no longer available.")),
                      ),
                    ),
                  );
                }
              },
            },
          );
          return source;
        }),
        (source) => Effect.sync(() => source.close()),
      ),
    );
    // `scan` emits its seed first; skipping it keeps the row "loading" until the first frame.
    return Atom.make(
      frames.pipe(
        Stream.scan(() => EMPTY_COMMAND_OUTPUT, applyCommandOutputFrame),
        Stream.filter((view) => view !== EMPTY_COMMAND_OUTPUT),
      ),
    );
  });

  return {
    detail: ({ itemId, revision }) => detailAtom(JSON.stringify([itemId, revision])),
    commandOutput: ({ itemId }) => commandOutputAtom(itemId),
  };
};
