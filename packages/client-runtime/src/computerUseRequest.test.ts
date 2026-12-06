import { describe, expect, it } from "@effect/vitest";

import {
  computerUseRequestDisplay,
  computerUseRequestFailureMessage,
} from "./computerUseRequest.ts";

describe("computerUseRequest", () => {
  it("maps pending and answered states for local and inherited visibility", () => {
    expect(computerUseRequestDisplay({ computerUseStatus: "pending" }, "local")).toEqual({
      kind: "pending",
    });
    expect(computerUseRequestDisplay({ computerUseStatus: "pending" }, "inherited")).toEqual({
      kind: "pending-elsewhere",
      label: "Waiting in the original thread",
    });
    expect(computerUseRequestDisplay({ computerUseStatus: "enabled" }, "local")).toEqual({
      kind: "answered",
      outcome: "enabled",
      label: "Enabled",
    });
    expect(computerUseRequestDisplay({ computerUseStatus: "declined" }, "local")).toEqual({
      kind: "answered",
      outcome: "declined",
      label: "Declined",
    });
    expect(computerUseRequestDisplay({ computerUseStatus: "cancelled" }, "local")).toEqual({
      kind: "answered",
      outcome: "declined",
      label: "Closed without enabling",
    });
    expect(
      computerUseRequestDisplay(
        { computerUseStatus: "failed", failure: "Checksum mismatch" },
        "local",
      ),
    ).toEqual({
      kind: "answered",
      outcome: "failed",
      label: "Checksum mismatch",
    });
  });

  it("formats domain errors and falls back for unknown errors", () => {
    expect(
      computerUseRequestFailureMessage({
        _tag: "ComputerUseRequestError",
        message: "Download failed",
      }),
    ).toBe("Download failed");
    expect(computerUseRequestFailureMessage(new Error("boom"))).toBe(
      "Could not enable Desktop Automation. Try again.",
    );
  });
});
