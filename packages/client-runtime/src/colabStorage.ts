import type { ColabRequest, McpServerConfig, McpStdioTransport } from "@t3tools/contracts";

export type ColabLocation = { mode: "auto" | "drive" | "folder" | "upload"; directory: string };

export function colabLocation(config?: McpServerConfig): ColabLocation {
  const transport = config?.transport;
  const env = transport?.type === "stdio" ? transport.env : [];
  const mode = env.find((e) => e.name === "K3_COLAB_STORAGE")?.value;
  if (mode === "upload")
    return {
      mode,
      directory: env.find((e) => e.name === "K3_COLAB_DRIVE_FOLDER")?.value ?? "K3 Colab",
    };
  return mode === "folder" || mode === "drive"
    ? {
        mode,
        directory:
          env.find((e) => e.name === (mode === "drive" ? "K3_COLAB_DRIVE_ROOT" : "K3_COLAB_HOME"))
            ?.value ?? "",
      }
    : { mode: "auto", directory: "" };
}

export function colabRequest(input: ColabRequest, location: ColabLocation): ColabRequest {
  return location.mode === "auto"
    ? input
    : { ...input, storage: { mode: location.mode, directory: location.directory.trim() } };
}

export function matchesColabTransport(
  actual: McpServerConfig["transport"],
  expected: McpStdioTransport,
  changing = false,
) {
  if (
    actual.type !== "stdio" ||
    actual.command !== expected.command ||
    actual.args.length !== expected.args.length ||
    !expected.args.every((arg, i) => actual.args[i] === arg)
  )
    return false;
  const keep = (entry: { name: string }) =>
    !changing ||
    !["K3_COLAB_HOME", "K3_COLAB_STORAGE", "K3_COLAB_DRIVE_ROOT", "K3_COLAB_DRIVE_FOLDER"].includes(
      entry.name,
    );
  const saved = actual.env.filter(keep);
  const next = expected.env.filter(keep);
  return (
    saved.length === next.length &&
    next.every(({ name, value }) =>
      saved.some((e) => e.name === name && !e.valueRedacted && e.value === value),
    )
  );
}
