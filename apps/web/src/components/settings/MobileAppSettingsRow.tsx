import { QrCodeIcon } from "lucide-react";
import { msg, T, useGT, useMessages, Var } from "gt-react";

import { AndroidIcon, AppleIcon } from "../Icons";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { QRCodeSvg } from "../ui/qr-code";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const stores = [
  {
    label: msg("iPhone and iPad"),
    store: "App Store",
    url: "https://apps.apple.com/app/k3-code/id6844303075",
    Icon: AppleIcon,
  },
  {
    label: "Android",
    store: "Android APK",
    url: "https://k3code.kinocode.jp/download#android",
    Icon: AndroidIcon,
  },
];

export function MobileAppSettingsRow({ inRelay = false }: { inRelay?: boolean }) {
  const searchableSetting = useSearchableSetting();
  const setting = searchableSetting("mobile-app");
  const gt = useGT();
  const m = useMessages();
  return (
    <SettingsRow
      {...setting}
      id={inRelay ? "k3-mobile-download" : setting.id}
      description={gt`Connect to your server from your phone or tablet.`}
      control={
        <div className="flex flex-wrap items-center gap-3">
          {stores.map(({ label, store, url, Icon }) => (
            <div key={store} className="flex items-center gap-1">
              <Button
                size="sm"
                variant="outline"
                render={<a href={url} target="_blank" rel="noreferrer noopener" />}
              >
                <Icon />
                {m(label)}
              </Button>
              <Popover>
                <PopoverTrigger
                  aria-label={gt`${{ store }} link`}
                  render={<Button size="sm" variant="ghost" />}
                >
                  <QrCodeIcon />
                </PopoverTrigger>
                <PopoverPopup align="end">
                  <div className="flex flex-col items-center gap-3">
                    <PopoverTitle>{store}</PopoverTitle>
                    <p className="text-xs text-muted-foreground">
                      <T>Scan with your phone camera.</T>
                    </p>
                    <div className="rounded-lg bg-white p-1.5">
                      <QRCodeSvg
                        value={url}
                        size={128}
                        level="M"
                        marginSize={1}
                        title={gt`${{ store }} link`}
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      render={<a href={url} target="_blank" rel="noreferrer noopener" />}
                    >
                      <T>
                        Open <Var>{store}</Var>
                      </T>
                    </Button>
                  </div>
                </PopoverPopup>
              </Popover>
            </div>
          ))}
        </div>
      }
    />
  );
}
