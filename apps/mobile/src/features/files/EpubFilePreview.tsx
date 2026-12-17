import { epubPreviewUrl } from "@t3tools/shared/filePreview";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { FilePreviewModal } from "../../components/ui/FilePreviewModal";
import { useContentBottomInset, useContentTopInset } from "../../components/ui/useBarInset";
import { isLocalAttachmentUri } from "../../lib/attachmentDownload";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { FilePreviewLoading, FilePreviewNotice } from "./FilePreviewFeedback";

export function EpubFilePreview(props: { readonly uri: string | null; readonly name: string }) {
  const gt = useGT();
  const header = useContentTopInset();
  const bottom = useContentBottomInset();
  const url = props.uri ? epubPreviewUrl(props.uri, props.name) : null;
  const [failed, setFailed] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  if (!props.uri) return <FilePreviewLoading message={gt`Loading file...`} />;
  if (isLocalAttachmentUri(props.uri)) {
    return (
      <View
        className="flex-1 items-center justify-center gap-4 bg-sheet px-6"
        style={{ paddingTop: header, paddingBottom: bottom }}
      >
        <AppText className="text-center text-base text-foreground">{props.name}</AppText>
        <View>
          <Button
            tone="primary"
            label={gt`Open in file viewer`}
            onPress={() => setViewerOpen(true)}
          />
        </View>
        {viewerOpen && (
          <FilePreviewModal
            source={{
              kind: "document",
              uri: props.uri,
              name: props.name,
              mimeType: "application/epub+zip",
            }}
            onRequestClose={() => setViewerOpen(false)}
          />
        )}
      </View>
    );
  }
  if (!url || failed) {
    return (
      <View className="flex-1 bg-sheet" style={{ paddingTop: header }}>
        <FilePreviewNotice title={gt`No preview for this file`}>
          {gt`The file could not be rendered.`}
        </FilePreviewNotice>
      </View>
    );
  }
  const page = url.split("#", 1)[0];
  return (
    <View
      className="flex-1 bg-sheet"
      style={{ flex: 1, paddingTop: header, paddingBottom: bottom }}
    >
      <WebView
        source={{ uri: url }}
        originWhitelist={["*"]}
        accessibilityLabel={props.name}
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction
        allowFileAccess={false}
        mixedContentMode="never"
        textZoom={100}
        injectedJavaScript={
          'window.ReactNativeWebView.postMessage(document.getElementById("t3-epub-preview") ? "ready" : "unavailable"); true;'
        }
        onMessage={(event) => {
          if (event.nativeEvent.data === "unavailable") setFailed(true);
        }}
        onShouldStartLoadWithRequest={(request) =>
          request.url === "about:srcdoc" ||
          request.url === "about:blank" ||
          request.url.split("#", 1)[0] === page
        }
        onOpenWindow={(event) => {
          void tryOpenWebLink(event.nativeEvent.targetUrl, "file-preview");
        }}
        onError={() => setFailed(true)}
        onHttpError={(event) => {
          if (event.nativeEvent.url.split("#", 1)[0] === page) setFailed(true);
        }}
        startInLoadingState
        renderLoading={() => <FilePreviewLoading message={gt`Loading file...`} />}
        style={{ flex: 1, backgroundColor: "transparent" }}
      />
    </View>
  );
}
