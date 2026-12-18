import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import type {
  GoogleWorkspaceOperation,
  GoogleWorkspaceResult,
  GoogleWorkspaceService,
} from "@t3tools/contracts";

export const scopes = {
  drive: "drive",
  gmail: "gmail.readonly",
  calendar: "calendar.events.owned",
  docs: "documents",
  sheets: "spreadsheets",
} as const;
export function serviceFor(input: GoogleWorkspaceOperation): GoogleWorkspaceService {
  switch (input.op) {
    case "message":
    case "gmail":
      return "gmail";
    case "event":
    case "calendar":
    case "deleteEvent":
      return "calendar";
    case "appendDocument":
    case "document":
      return "docs";
    case "appendSheet":
    case "spreadsheet":
      return "sheets";
    default:
      return "drive";
  }
}

export class WorkspaceFailure extends Schema.TaggedError<WorkspaceFailure>()("WorkspaceFailure", {
  reason: Schema.Literals(["auth", "permission", "failed", "unavailable"]),
}) {}
export const failed = (reason: WorkspaceFailure["reason"]) => new WorkspaceFailure({ reason });
export async function googleJson(url: string, init: RequestInit, signal: AbortSignal) {
  // oxlint-disable-next-line effecttsgo/global-fetch -- OAuth とバイナリ送信を同じ AbortSignal で中断する境界。
  const response = await fetch(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
  });
  if (!response.ok)
    throw failed(
      response.status === 401 ? "auth" : response.status === 403 ? "permission" : "failed",
    );
  if (response.status === 204) return {};
  const data: unknown = await response.json();
  return record(data);
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}
function rows(value: unknown) {
  return Array.isArray(value) ? value.map(record) : [];
}
function str(value: unknown) {
  return typeof value === "string" ? value : "";
}
function mailText(part: Record<string, unknown>): string {
  if (part.mimeType === "text/plain")
    return Buffer.from(str(record(part.body).data), "base64url")
      .toString("utf8")
      .slice(0, 30000);
  return rows(part.parts).map(mailText).filter(Boolean).join("\n").slice(0, 30000);
}
export async function workspaceApi(
  token: string,
  input: GoogleWorkspaceOperation,
  signal: AbortSignal,
): Promise<GoogleWorkspaceResult> {
  const request = (
    path: string,
    params: Record<string, string> = {},
    method = "GET",
    json?: unknown,
  ) => {
    const url = new URL("https://" + path);
    url.search = new URLSearchParams(params).toString();
    return googleJson(
      url.href,
      {
        method,
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        ...(json === undefined ? {} : { body: JSON.stringify(json) }),
      },
      signal,
    );
  };
  const drive = "www.googleapis.com/drive/v3/";
  const mail = "gmail.googleapis.com/gmail/v1/users/me/messages";
  const events = "www.googleapis.com/calendar/v3/calendars/primary/events";
  const docs = "docs.googleapis.com/v1/documents/";
  const sheets = "sheets.googleapis.com/v4/spreadsheets/";
  const done: GoogleWorkspaceResult = { kind: "workspace", items: [] };
  const page = "page" in input && input.page ? { pageToken: input.page } : {};
  const next = (data: Record<string, unknown>) =>
    str(data.nextPageToken) ? { next: str(data.nextPageToken) } : {};
  switch (input.op) {
    case "drive": {
      const q = input.query.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
      const [files, about] = await Promise.all([
        request(drive + "files", {
          q: "trashed = false" + (q ? " and name contains '" + q + "'" : ""),
          fields: "nextPageToken,files(id,name,mimeType)",
          orderBy: "modifiedTime desc",
          pageSize: "25",
          ...page,
        }),
        request(drive + "about", { fields: "storageQuota" }),
      ]);
      const quota = record(about.storageQuota);
      return {
        ...done,
        ...next(files),
        used: str(quota.usage),
        limit: str(quota.limit),
        items: rows(files.files).map((f) => ({
          id: str(f.id),
          title: str(f.name),
          detail: str(f.mimeType),
        })),
      };
    }
    case "trash":
    case "rename":
      await request(
        drive + "files/" + input.id,
        { supportsAllDrives: "true" },
        "PATCH",
        "text" in input ? { name: input.text } : { trashed: true },
      );
      return done;
    case "upload": {
      const bytes = Buffer.from(input.data, "base64");
      if (bytes.length > 1048576 || bytes.toString("base64") !== input.data) throw failed("failed");
      const boundary = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("hex");
      const body = Buffer.concat([
        Buffer.from(
          "--" +
            boundary +
            "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
            JSON.stringify({ name: input.name }) +
            "\r\n--" +
            boundary +
            "\r\nContent-Type: application/octet-stream\r\n\r\n",
        ),
        bytes,
        Buffer.from("\r\n--" + boundary + "--\r\n"),
      ]);
      const file = await googleJson(
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart",
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "multipart/related; boundary=" + boundary,
          },
          body,
        },
        signal,
      );
      return {
        ...done,
        items: [{ id: str(file.id), title: input.name, detail: str(file.mimeType) }],
      };
    }
    case "calendar": {
      const data = await request(events, {
        timeMin: DateTime.formatIso(DateTime.nowUnsafe()),
        singleEvents: "true",
        orderBy: "startTime",
        maxResults: "25",
        q: input.query,
        ...page,
      });
      return {
        ...done,
        ...next(data),
        items: rows(data.items).map((e) => ({
          id: str(e.id),
          title: str(e.summary),
          detail: str(record(e.start).dateTime) || str(record(e.start).date),
        })),
      };
    }
    case "event": {
      if (!(Date.parse(input.end) > Date.parse(input.start))) throw failed("failed");
      await request(events, {}, "POST", {
        summary: input.text,
        start: { dateTime: DateTime.formatIso(DateTime.makeUnsafe(input.start)) },
        end: { dateTime: DateTime.formatIso(DateTime.makeUnsafe(input.end)) },
      });
      return done;
    }
    case "deleteEvent":
      await request(events + "/" + input.id, {}, "DELETE");
      return done;
    case "gmail": {
      const data = await request(mail, { q: input.query, maxResults: "10", ...page });
      const items = await Promise.all(
        rows(data.messages).map(async (m) => {
          const id = str(m.id);
          const msg = await request(mail + "/" + encodeURIComponent(id), {
            format: "metadata",
            fields: "payload/headers,snippet",
          });
          const headers = rows(record(msg.payload).headers);
          const get = (key: string) =>
            str(headers.find((h) => str(h.name).toLowerCase() === key)?.value);
          return {
            id,
            title: get("subject") || str(msg.snippet),
            detail: get("from") + " · " + get("date"),
          };
        }),
      );
      return { ...done, items, ...next(data) };
    }
    case "message": {
      const msg = await request(mail + "/" + input.id, { format: "full" });
      return {
        ...done,
        items: [
          {
            id: input.id,
            title: str(msg.snippet),
            detail: mailText(record(msg.payload)) || str(msg.snippet),
          },
        ],
      };
    }
    case "document": {
      const doc = await request(docs + input.id);
      const detail = rows(record(doc.body).content)
        .flatMap((p) =>
          rows(record(p.paragraph).elements).map((e) => str(record(e.textRun).content)),
        )
        .join("")
        .slice(0, 30000);
      return { ...done, items: [{ id: input.id, title: str(doc.title), detail }] };
    }
    case "appendDocument":
      await request(docs + input.id + ":batchUpdate", {}, "POST", {
        requests: [{ insertText: { endOfSegmentLocation: {}, text: input.text + "\n" } }],
      });
      return done;
    case "spreadsheet": {
      const data = await request(sheets + input.id + "/values/A1:Z100");
      return {
        ...done,
        items: [
          {
            id: input.id,
            title: str(data.range),
            detail: (Array.isArray(data.values) ? data.values : [])
              .map((row) => (Array.isArray(row) ? row.join("\t") : ""))
              .join("\n")
              .slice(0, 30000),
          },
        ],
      };
    }
    case "appendSheet":
      await request(sheets + input.id + "/values/A:Z:append", { valueInputOption: "RAW" }, "POST", {
        values: [input.text.split("\t")],
      });
      return done;
  }
}
