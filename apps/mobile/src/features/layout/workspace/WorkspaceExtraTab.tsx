import type { ReactNode } from "react";
import { type NavigationTab } from "./navigation-tab-order";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { ArchivedThreadsRouteScreen } from "../../archive/ArchivedThreadsRouteScreen";
import { SettingsBotsRouteScreen } from "../../settings/SettingsBotsRouteScreen";
import { SettingsEnvironmentsRouteScreen } from "../../settings/SettingsEnvironmentsRouteScreen";
import { SettingsProjectOverviewRouteScreen } from "../../settings/SettingsProjectOverviewRouteScreen";
import { SettingsScheduledTasksRouteScreen } from "../../settings/SettingsScheduledTasksRouteScreen";
import { UsageRouteScreen } from "../../usage/UsageRouteScreen";
import { WorkflowsScreen } from "../../workflows/WorkflowsScreen";

export type WorkspaceExtraTabName = Exclude<NavigationTab, "threads" | "pullRequests" | "issues">;

export function WorkspaceExtraTab(props: {
  readonly tab: WorkspaceExtraTabName;
  readonly headerTrailing?: ReactNode;
}) {
  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      {props.tab === "workflows" ? (
        <WorkflowsScreen />
      ) : props.tab === "bots" ? (
        <SettingsBotsRouteScreen />
      ) : props.tab === "scheduledTasks" ? (
        <SettingsScheduledTasksRouteScreen />
      ) : props.tab === "projects" ? (
        <SettingsProjectOverviewRouteScreen />
      ) : props.tab === "environments" ? (
        <SettingsEnvironmentsRouteScreen />
      ) : props.tab === "archive" ? (
        <ArchivedThreadsRouteScreen />
      ) : (
        <UsageRouteScreen workspace headerTrailing={props.headerTrailing} />
      )}
    </>
  );
}
