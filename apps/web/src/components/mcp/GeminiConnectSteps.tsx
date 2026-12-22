import { T } from "gt-react";

/** Gemini Web's own screens, which K3 Code cannot skip. */
export function GeminiConnectSteps({ codes }: { readonly codes: boolean }) {
  return (
    <div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
      <p>
        {codes ? (
          <T>
            In Gemini Web, click Next, agree and connect, then paste the code on the K3 Code sign-in
            page and press Enter.
          </T>
        ) : (
          <T>
            In Gemini Web, click Next, agree and connect, then choose the access level and approve
            on the K3 Code sign-in page.
          </T>
        )}
      </p>
      <p>
        <T>
          Back in Gemini Web, wait for the screen that saves the custom app and click Connect.
          Nothing is saved until then.
        </T>
      </p>
      <p>
        <T>
          If Gemini says the server is already connected, delete the old K3 Code app there first.
        </T>
      </p>
    </div>
  );
}
