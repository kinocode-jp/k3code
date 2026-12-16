import { PopoutBounds, ScopedThreadRef } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import * as Schema from "effect/Schema";
import { readLocalStorageValue, writeLocalStorageValue } from "./hooks/useLocalStorage";

const Destination = Schema.Union([
  Schema.Struct({ kind: Schema.Literals(["thread", "project"]), threadRef: ScopedThreadRef }),
  Schema.Struct({
    kind: Schema.Literal("panel"),
    threadRef: ScopedThreadRef,
    surfaceId: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literals(["activity", "attention", "resources"]) }),
]);
export type Destination = typeof Destination.Type;
export type ToolDestination = Exclude<Destination, { kind: "thread" | "project" }>;
const Layout = Schema.Array(
  Schema.Struct({
    destination: Destination,
    pinned: Schema.Boolean,
    bounds: Schema.optionalKey(PopoutBounds),
  }),
);
export type Placement = (typeof Layout.Type)[number];
const STORAGE_KEY = "k3code:popouts:v1";

export function destinationKey(destination: Destination) {
  if (!("threadRef" in destination)) return "tool:" + destination.kind;
  const thread = scopedThreadKey(destination.threadRef);
  return destination.kind === "panel" ? JSON.stringify([thread, destination.surfaceId]) : thread;
}

export function readLayout() {
  return readLocalStorageValue(STORAGE_KEY, [], Layout);
}
export function saveLayout(layout: ReadonlyArray<Placement>) {
  writeLocalStorageValue(STORAGE_KEY, layout, [], Layout);
}

export function outsideWindow(point: { x: number; y: number }) {
  return (
    point.x < 0 || point.y < 0 || point.x >= window.innerWidth || point.y >= window.innerHeight
  );
}
