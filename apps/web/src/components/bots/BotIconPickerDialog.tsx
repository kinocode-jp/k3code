import {
  BOT_AVATAR_PRESETS,
  BOT_ICON_MAX_BYTES,
  botDefaultIcon,
  type ProjectBotBodyColor,
  type ProjectHexColor,
  type ProjectIconColor,
  type ProjectIconOverride,
} from "@t3tools/contracts";
import {
  BOT_BODY_PALETTES,
  BOT_CHARACTER_PALETTES,
  BOT_CHARACTERS,
  BOT_EYE_BLACK,
  BOT_EYE_WHITE,
  BOT_MUSHROOM_SHADE,
  getBotCharacter,
  isBotHexColor,
  normalizeBotHexColor,
} from "@t3tools/shared/botCharacters";
import { T, useGT, useMessages } from "gt-react";
import { ImageUpIcon, RotateCcwIcon } from "lucide-react";
import { useRef, useState } from "react";

import { cn } from "~/lib/utils";
import {
  filterProjectIconNames,
  firstEmoji,
  isValidProjectMonogram,
  PROJECT_EMOJIS,
  PROJECT_ICON_COLORS,
} from "~/projectIconOptions";
import { deriveProjectIdentity } from "~/projectIdentity";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { BotDraftAvatarPreview, BotPresetGlyph, type BotDraftIcon } from "./BotAvatar";

type PickerMode = "lucide" | "emoji" | "monogram" | "image";

const CURATED_BOT_ICON_NAMES = BOT_AVATAR_PRESETS.map((preset) => preset.name);

function iconLabel(name: string): string {
  const character = getBotCharacter(name);
  if (character !== null) return character.label;
  return name
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function readFileAsBase64(
  file: File,
): Promise<{ readonly dataUrl: string; readonly base64: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      const comma = dataUrl.indexOf(",");
      const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
      resolve({ dataUrl, base64 });
    };
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file."));
    reader.readAsDataURL(file);
  });
}

function rasterizeSvgDataUrlToPng(
  svgDataUrl: string,
  size = 256,
): Promise<{ readonly dataUrl: string; readonly base64: string } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        const natW = img.naturalWidth || size;
        const natH = img.naturalHeight || size;
        const scale = Math.min(size / natW, size / natH);
        const drawW = natW * scale;
        const drawH = natH * scale;
        ctx.drawImage(img, (size - drawW) / 2, (size - drawH) / 2, drawW, drawH);
        const dataUrl = canvas.toDataURL("image/png");
        const comma = dataUrl.indexOf(",");
        if (comma < 0) {
          resolve(null);
          return;
        }
        resolve({ dataUrl, base64: dataUrl.slice(comma + 1) });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = svgDataUrl;
  });
}

export function BotIconPickerDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly botName: string;
  readonly fallbackBotId?: string;
  readonly currentIcon: ProjectIconOverride | null;
  readonly hasCustomImage?: boolean;
  readonly saving?: boolean;
  readonly onApplyOverride: (icon: ProjectIconOverride) => void | Promise<void>;
  readonly onUploadImage: (input: {
    readonly filename: string;
    readonly contentBase64: string;
    readonly previewUrl: string;
  }) => void | Promise<void>;
  readonly onReset?: () => void | Promise<void>;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="w-full sm:w-[33rem]">
        <BotIconPickerBody
          botName={props.botName}
          fallbackBotId={props.fallbackBotId}
          currentIcon={props.currentIcon}
          hasCustomImage={props.hasCustomImage ?? false}
          saving={props.saving ?? false}
          onClose={() => props.onOpenChange(false)}
          onApplyOverride={props.onApplyOverride}
          onUploadImage={props.onUploadImage}
          onReset={props.onReset}
        />
      </DialogPopup>
    </Dialog>
  );
}

function BotIconPickerBody(props: {
  readonly botName: string;
  readonly fallbackBotId: string | undefined;
  readonly currentIcon: ProjectIconOverride | null;
  readonly hasCustomImage: boolean;
  readonly saving: boolean;
  readonly onClose: () => void;
  readonly onApplyOverride: (icon: ProjectIconOverride) => void | Promise<void>;
  readonly onUploadImage: (input: {
    readonly filename: string;
    readonly contentBase64: string;
    readonly previewUrl: string;
  }) => void | Promise<void>;
  readonly onReset: (() => void | Promise<void>) | undefined;
}) {
  const { currentIcon } = props;
  const gt = useGT();
  const m = useMessages();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const defaultPreset = botDefaultIcon(props.fallbackBotId ?? (props.botName || "bot"));
  const automatic = deriveProjectIdentity(props.botName || "Bot");

  const [mode, setMode] = useState<PickerMode>(
    props.hasCustomImage && currentIcon === null ? "image" : (currentIcon?.kind ?? "lucide"),
  );
  const [iconName, setIconName] = useState<string>(
    currentIcon?.kind === "lucide" ? currentIcon.name : defaultPreset.name,
  );
  const [color, setColor] = useState<ProjectIconColor>(
    currentIcon && currentIcon.kind !== "emoji" ? currentIcon.color : defaultPreset.color,
  );
  const [eyeColor, setEyeColor] = useState<ProjectHexColor | undefined>(
    currentIcon?.kind === "lucide" ? currentIcon.eyeColor : undefined,
  );
  const [eyeHexInput, setEyeHexInput] = useState<string>(
    currentIcon?.kind === "lucide" && currentIcon.eyeColor
      ? currentIcon.eyeColor
      : BOT_CHARACTER_PALETTES[
          currentIcon && currentIcon.kind !== "emoji" ? currentIcon.color : defaultPreset.color
        ].body,
  );
  const [bodyColor, setBodyColor] = useState<ProjectBotBodyColor | undefined>(
    currentIcon?.kind === "lucide" ? currentIcon.bodyColor : undefined,
  );
  const [letters, setLetters] = useState(
    currentIcon?.kind === "monogram" ? currentIcon.text : automatic.monogram,
  );
  const [emoji, setEmoji] = useState(currentIcon?.kind === "emoji" ? currentIcon.emoji : "🤖");
  const [query, setQuery] = useState("");
  const [customEmoji, setCustomEmoji] = useState(
    currentIcon?.kind === "emoji" &&
      !PROJECT_EMOJIS.some((option) => option.emoji === currentIcon.emoji)
      ? currentIcon.emoji
      : "",
  );
  const [uploaded, setUploaded] = useState<{
    readonly filename: string;
    readonly contentBase64: string;
    readonly previewUrl: string;
  } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const normalizedQuery = query.trim();
  const iconNames = normalizedQuery
    ? [
        ...BOT_CHARACTERS.filter(
          (character) =>
            character.id.includes(normalizedQuery.toLowerCase()) ||
            character.label.toLowerCase().includes(normalizedQuery.toLowerCase()),
        ).map((character) => character.id),
        ...filterProjectIconNames(normalizedQuery),
      ]
    : [
        ...new Set([
          ...(currentIcon?.kind === "lucide" ? [currentIcon.name] : []),
          ...CURATED_BOT_ICON_NAMES,
        ]),
      ];

  const monogram = letters.normalize("NFKC").trim().toUpperCase();
  const validMonogram = isValidProjectMonogram(monogram);
  const customEmojiEntered = customEmoji.trim() !== "";
  const parsedCustomEmoji = customEmojiEntered ? firstEmoji(customEmoji) : null;
  const invalidCustomEmoji = customEmojiEntered && parsedCustomEmoji === null;
  const activeEmoji = customEmojiEntered ? (parsedCustomEmoji ?? emoji) : emoji;

  const isBotCharacter = mode === "lucide" && getBotCharacter(iconName) !== null;
  const invalidEyeHex = isBotCharacter && normalizeBotHexColor(eyeHexInput) === null;
  const canSave =
    !props.saving &&
    ((mode === "lucide" && !invalidEyeHex) ||
      (mode === "monogram" && validMonogram) ||
      (mode === "emoji" && !invalidCustomEmoji) ||
      (mode === "image" && uploaded !== null));
  const activeEyeHex = eyeColor ?? BOT_CHARACTER_PALETTES[color].body;
  const activeBodyHex = !bodyColor
    ? BOT_MUSHROOM_SHADE.cap
    : bodyColor in BOT_BODY_PALETTES
      ? BOT_BODY_PALETTES[bodyColor as ProjectIconColor].cap
      : bodyColor;
  const lucideOverride: ProjectIconOverride = {
    kind: "lucide",
    name: iconName,
    color,
    ...(isBotCharacter && eyeColor !== undefined ? { eyeColor } : {}),
    ...(isBotCharacter && bodyColor !== undefined ? { bodyColor } : {}),
  };

  const previewDraft: BotDraftIcon | null =
    mode === "image" && uploaded !== null
      ? { kind: "upload", ...uploaded }
      : mode === "lucide"
        ? { kind: "override", icon: lucideOverride }
        : mode === "emoji"
          ? { kind: "override", icon: { kind: "emoji", emoji: activeEmoji } }
          : mode === "monogram" && validMonogram
            ? { kind: "override", icon: { kind: "monogram", text: monogram, color } }
            : null;

  const handleFileChange = async (file: File | null | undefined) => {
    setUploadError(null);
    if (!file) return;
    if (file.size === 0) {
      setUploadError(gt`Image file is empty.`);
      return;
    }
    if (file.size > BOT_ICON_MAX_BYTES) {
      setUploadError(gt`Image is too large. Choose an image under 512 KB.`);
      return;
    }
    if (!/\.(?:png|jpe?g|webp|gif|svg)$/i.test(file.name)) {
      setUploadError(gt`Unsupported image format. Use PNG, JPG, WebP, GIF, or SVG.`);
      return;
    }
    try {
      const { dataUrl, base64 } = await readFileAsBase64(file);
      if (/\.svg$/i.test(file.name)) {
        const png = await rasterizeSvgDataUrlToPng(dataUrl);
        if (png === null) {
          setUploadError(gt`Could not read the selected image.`);
          return;
        }
        const pngName = file.name.replace(/\.svg$/i, ".png");
        setUploaded({ filename: pngName, contentBase64: png.base64, previewUrl: png.dataUrl });
        return;
      }
      setUploaded({ filename: file.name, contentBase64: base64, previewUrl: dataUrl });
    } catch {
      setUploadError(gt`Could not read the selected image.`);
    }
  };

  const save = async () => {
    if (!canSave) return;
    if (mode === "image") {
      if (uploaded === null) return;
      await props.onUploadImage(uploaded);
      props.onClose();
      return;
    }
    const override: ProjectIconOverride =
      mode === "monogram"
        ? { kind: "monogram", text: monogram, color }
        : mode === "lucide"
          ? lucideOverride
          : { kind: "emoji", emoji: activeEmoji };
    await props.onApplyOverride(override);
    props.onClose();
  };

  return (
    <>
      <DialogHeader>
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border bg-muted/50">
            <BotDraftAvatarPreview
              draft={previewDraft}
              fallbackBotId={props.fallbackBotId}
              className="size-6 text-lg"
            />
          </div>
          <div className="min-w-0 flex-1">
            <DialogTitle>
              <T>Choose bot icon</T>
            </DialogTitle>
            <DialogDescription>
              <T>Pick a shape and color, emoji, monogram, or register your own image.</T>
            </DialogDescription>
          </div>
        </div>
      </DialogHeader>

      <DialogPanel className="flex min-h-0 flex-col">
        <div className="flex min-h-0 flex-col gap-3">
          <ToggleGroup
            aria-label={gt`Icon type`}
            variant="segmented"
            value={[mode]}
            onValueChange={(next) => {
              const value = next[0];
              if (
                value === "lucide" ||
                value === "emoji" ||
                value === "monogram" ||
                value === "image"
              ) {
                setMode(value);
              }
            }}
          >
            <Toggle value="lucide">
              <T>Icons</T>
            </Toggle>
            <Toggle value="emoji">
              <T>Emoji</T>
            </Toggle>
            <Toggle value="monogram">
              <T>Monogram</T>
            </Toggle>
            <Toggle value="image">
              <T>Image</T>
            </Toggle>
          </ToggleGroup>

          {mode === "lucide" ? (
            <>
              <Input
                size="sm"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={gt`Search all icons…`}
                aria-label={gt`Search icons`}
              />
              <div className="overflow-hidden rounded-lg border border-border">
                <ScrollArea className="h-44">
                  <div className="grid grid-cols-6 gap-1.5 p-2 sm:grid-cols-8">
                    {iconNames.map((name) => {
                      const selected = iconName === name;
                      return (
                        <button
                          key={name}
                          type="button"
                          aria-label={iconLabel(name)}
                          aria-pressed={selected}
                          onClick={() => setIconName(name)}
                          className={cn(
                            "flex size-10 items-center justify-center rounded-lg border transition-colors",
                            selected
                              ? "border-primary bg-primary/10"
                              : "border-transparent hover:bg-muted/60",
                          )}
                        >
                          <BotPresetGlyph
                            name={name}
                            color={color}
                            eyeColor={eyeColor}
                            bodyColor={bodyColor}
                            className="size-6"
                          />
                        </button>
                      );
                    })}
                  </div>
                </ScrollArea>
              </div>
            </>
          ) : null}

          {mode === "emoji" ? (
            <div className="flex flex-col gap-2">
              <Input
                size="sm"
                value={customEmoji}
                onChange={(event) => setCustomEmoji(event.target.value)}
                placeholder={gt`Or paste any emoji…`}
                aria-label={gt`Custom emoji`}
              />
              {invalidCustomEmoji ? (
                <p className="text-xs text-destructive">
                  <T>Enter a valid emoji.</T>
                </p>
              ) : null}
              <div className="overflow-hidden rounded-lg border border-border">
                <ScrollArea className="h-44">
                  <div className="grid grid-cols-6 gap-1.5 p-2 sm:grid-cols-8">
                    {PROJECT_EMOJIS.map((option) => {
                      const selected = !customEmojiEntered && emoji === option.emoji;
                      return (
                        <button
                          key={option.emoji}
                          type="button"
                          aria-label={m(option.label)}
                          aria-pressed={selected}
                          onClick={() => {
                            setCustomEmoji("");
                            setEmoji(option.emoji);
                          }}
                          className={cn(
                            "flex size-10 items-center justify-center rounded-lg border text-lg transition-colors",
                            selected
                              ? "border-primary bg-primary/10"
                              : "border-transparent hover:bg-muted/60",
                          )}
                        >
                          {option.emoji}
                        </button>
                      );
                    })}
                  </div>
                </ScrollArea>
              </div>
            </div>
          ) : null}

          {mode === "monogram" ? (
            <div className="flex flex-col gap-2">
              <Input
                size="sm"
                value={letters}
                maxLength={4}
                onChange={(event) => setLetters(event.target.value)}
                placeholder={gt`1–2 characters`}
                aria-label={gt`Monogram characters`}
              />
              {!validMonogram ? (
                <p className="text-xs text-destructive">
                  <T>Use 1 or 2 letters or digits.</T>
                </p>
              ) : null}
            </div>
          ) : null}

          {mode === "image" ? (
            <div className="flex flex-col gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                className="hidden"
                onChange={(event) => {
                  void handleFileChange(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-36 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/30 px-4 py-5 text-center transition-colors hover:bg-muted/60"
              >
                {uploaded !== null ? (
                  <>
                    <img
                      src={uploaded.previewUrl}
                      alt=""
                      className="size-16 rounded-xl border border-border object-cover"
                    />
                    <span className="max-w-full truncate text-xs font-medium text-foreground">
                      {uploaded.filename}
                    </span>
                    <span className="text-2xs text-muted-foreground">
                      <T>Click to choose another image</T>
                    </span>
                  </>
                ) : (
                  <>
                    <ImageUpIcon className="size-7 text-muted-foreground" aria-hidden />
                    <span className="text-sm font-medium text-foreground">
                      <T>Upload custom icon image</T>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      <T>PNG, JPG, WebP, GIF, or SVG up to 512 KB</T>
                    </span>
                  </>
                )}
              </button>
              {uploadError ? <p className="text-xs text-destructive">{uploadError}</p> : null}
            </div>
          ) : null}

          {mode === "lucide" || mode === "monogram" ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  {isBotCharacter ? <T>Eye color</T> : <T>Color</T>}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {PROJECT_ICON_COLORS.map((swatch) => {
                    const selected = eyeColor === undefined && color === swatch.value;
                    return (
                      <button
                        key={swatch.value}
                        type="button"
                        aria-label={m(swatch.label)}
                        aria-pressed={selected}
                        onClick={() => {
                          setColor(swatch.value);
                          setEyeColor(undefined);
                          setEyeHexInput(BOT_CHARACTER_PALETTES[swatch.value].body);
                        }}
                        className={cn(
                          "flex size-6 items-center justify-center rounded-full border-2 transition-transform",
                          selected ? "scale-110 border-foreground" : "border-transparent",
                        )}
                      >
                        <span className={cn("size-4 rounded-full", swatch.swatchClassName)} />
                      </button>
                    );
                  })}
                  {isBotCharacter ? (
                    <>
                      {(
                        [
                          { hex: BOT_EYE_WHITE as ProjectHexColor, label: gt`White` },
                          { hex: BOT_EYE_BLACK as ProjectHexColor, label: gt`Black` },
                        ] as const
                      ).map((extra) => {
                        const selected = eyeColor?.toLowerCase() === extra.hex;
                        return (
                          <button
                            key={extra.hex}
                            type="button"
                            aria-label={extra.label}
                            aria-pressed={selected}
                            onClick={() => {
                              setEyeColor(extra.hex);
                              setEyeHexInput(extra.hex);
                            }}
                            className={cn(
                              "flex size-6 items-center justify-center rounded-full border-2 transition-transform",
                              selected ? "scale-110 border-foreground" : "border-transparent",
                            )}
                          >
                            <span
                              className="size-4 rounded-full border border-border"
                              style={{ backgroundColor: extra.hex }}
                            />
                          </button>
                        );
                      })}
                      <label
                        className={cn(
                          "relative flex size-6 cursor-pointer items-center justify-center overflow-hidden rounded-full border-2 transition-transform",
                          eyeColor !== undefined &&
                            eyeColor.toLowerCase() !== BOT_EYE_WHITE &&
                            eyeColor.toLowerCase() !== BOT_EYE_BLACK
                            ? "scale-110 border-foreground"
                            : "border-border",
                        )}
                      >
                        <span
                          className="size-4 rounded-full"
                          style={{ backgroundColor: activeEyeHex }}
                        />
                        <input
                          type="color"
                          aria-label={gt`Custom eye color`}
                          value={activeEyeHex}
                          onChange={(event) => {
                            const next = normalizeBotHexColor(event.target.value);
                            if (next) {
                              setEyeColor(next);
                              setEyeHexInput(next);
                            }
                          }}
                          className="absolute inset-0 cursor-pointer opacity-0"
                        />
                      </label>
                      <Input
                        size="sm"
                        value={eyeHexInput}
                        aria-label={gt`Eye color hex`}
                        aria-invalid={invalidEyeHex}
                        maxLength={7}
                        onChange={(event) => {
                          const raw = event.target.value;
                          setEyeHexInput(raw);
                          const parsed = normalizeBotHexColor(raw);
                          if (parsed) setEyeColor(parsed);
                        }}
                        className="w-24"
                      />
                    </>
                  ) : null}
                </div>
                {invalidEyeHex ? (
                  <p className="text-xs text-destructive">
                    <T>Enter a 6-digit hex color (e.g. #ff6e61).</T>
                  </p>
                ) : null}
              </div>

              {isBotCharacter ? (
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-muted-foreground">
                    <T>Body color</T>
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      aria-label={gt`Default`}
                      aria-pressed={bodyColor === undefined}
                      onClick={() => setBodyColor(undefined)}
                      className={cn(
                        "flex size-6 items-center justify-center rounded-full border-2 transition-transform",
                        bodyColor === undefined
                          ? "scale-110 border-foreground"
                          : "border-transparent",
                      )}
                    >
                      <span
                        className="size-4 rounded-full border border-border"
                        style={{ backgroundColor: BOT_MUSHROOM_SHADE.cap }}
                      />
                    </button>
                    {PROJECT_ICON_COLORS.map((swatch) => {
                      const selected = bodyColor === swatch.value;
                      return (
                        <button
                          key={swatch.value}
                          type="button"
                          aria-label={m(swatch.label)}
                          aria-pressed={selected}
                          onClick={() => setBodyColor(swatch.value)}
                          className={cn(
                            "flex size-6 items-center justify-center rounded-full border-2 transition-transform",
                            selected ? "scale-110 border-foreground" : "border-transparent",
                          )}
                        >
                          <span
                            className="size-4 rounded-full border border-border"
                            style={{ backgroundColor: BOT_BODY_PALETTES[swatch.value].cap }}
                          />
                        </button>
                      );
                    })}
                    <label
                      className={cn(
                        "relative flex size-6 cursor-pointer items-center justify-center overflow-hidden rounded-full border-2 transition-transform",
                        isBotHexColor(bodyColor) ? "scale-110 border-foreground" : "border-border",
                      )}
                    >
                      <span
                        className="size-4 rounded-full"
                        style={{ backgroundColor: activeBodyHex }}
                      />
                      <input
                        type="color"
                        aria-label={gt`Custom body color`}
                        value={activeBodyHex}
                        onChange={(event) => {
                          const next = normalizeBotHexColor(event.target.value);
                          if (next) setBodyColor(next);
                        }}
                        className="absolute inset-0 cursor-pointer opacity-0"
                      />
                    </label>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </DialogPanel>

      <DialogFooter className="flex-row items-center justify-between">
        {props.onReset ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={props.saving}
            onClick={() => {
              void Promise.resolve(props.onReset?.()).then(() => props.onClose());
            }}
          >
            <RotateCcwIcon className="size-3.5" />
            <T>Automatic</T>
          </Button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={props.onClose}>
            <T>Cancel</T>
          </Button>
          <Button type="button" size="sm" disabled={!canSave} onClick={() => void save()}>
            <T>Save icon</T>
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}
