import { isWebUrl } from "../browser/webUrl";
import { readLocalApi } from "../localApi";

// ブラウザのユーザー操作が有効な間にタブを確保し、認証URLの取得後に遷移する。
export function reserveSignInTab() {
  if (window.desktopBridge) return null;
  try {
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    return tab;
  } catch {
    return null;
  }
}

export async function openSignInPage(url: string, tab: Window | null) {
  try {
    if (!isWebUrl(url)) throw new Error();
    if (tab && !tab.closed) {
      const link = tab.document.createElement("a");
      link.rel = "noreferrer";
      link.href = url;
      tab.document.body.append(link);
      link.click();
    } else {
      const api = readLocalApi();
      if (!api) return false;
      await api.shell.openExternal(url);
    }
    return true;
  } catch {
    tab?.close();
    return false;
  }
}
