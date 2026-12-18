import { describe, expect, it } from "vite-plus/test";

import { parseStoreInstallOutput } from "./MicrosoftStore.ts";

describe("parseStoreInstallOutput", () => {
  it("ストアの取り込み結果を読み分ける", () => {
    expect(parseStoreInstallOutput("none\r\n")).toBe("none");
    expect(parseStoreInstallOutput("blocked\n")).toBe("blocked");
    expect(parseStoreInstallOutput("started\r\nresult:Completed\r\n")).toBe("started");
    // 取り込み中にストアがアプリを閉じると、結果の行は届かない。
    expect(parseStoreInstallOutput("started\r\n")).toBe("started");
    expect(parseStoreInstallOutput("started\r\nresult:Canceled\r\n")).toBe("failed");
    expect(parseStoreInstallOutput("started\r\nresult:OtherError\r\n")).toBe("failed");
    expect(parseStoreInstallOutput("failed\r\n")).toBe("failed");
    expect(parseStoreInstallOutput("")).toBe("failed");
  });
});
