import { useEffect, useEffectEvent, useState } from "react";

export function useHtmlRenderSource(
  platform: string,
  uri: string,
  themeFragment: string,
  readFile: (uri: string) => Promise<string>,
  onLoadError?: () => void,
) {
  const localUri = platform === "android" && uri.startsWith("file://") ? uri : null;
  const [document, setDocument] = useState<{ uri: string; html: string } | null>(null);
  const onReadError = useEffectEvent(() => onLoadError?.());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Android の WebView にファイルアクセスを許可せず、アプリが保存したページ本文を渡す。
  useEffect(() => {
    if (!localUri) return;
    let active = true;
    void readFile(localUri).then(
      (html) => {
        if (!active) return;
        if (!html.trim()) onReadError();
        else setDocument({ uri: localUri, html });
      },
      () => {
        if (active) onReadError();
      },
    );
    return () => {
      active = false;
    };
  }, [localUri, readFile]);
  const source =
    localUri === null
      ? { uri: uri + themeFragment }
      : document?.uri === localUri
        ? { html: document.html, baseUrl: "about:blank" }
        : null;
  return { source, localUri };
}
