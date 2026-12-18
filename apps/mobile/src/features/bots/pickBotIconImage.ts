import * as ImagePicker from "expo-image-picker";

export interface PickedBotIconImage {
  readonly filename: string;
  readonly contentBase64: string;
  readonly previewUri?: string | undefined;
}

/** Picks a single square-ish image from the device library with base64 data for upload. */
export async function pickBotIconImage(): Promise<PickedBotIconImage | null> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) return null;
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.75,
    base64: true,
  });
  if (result.canceled || result.assets.length === 0) return null;
  const asset = result.assets[0];
  if (!asset?.base64) return null;
  const rawName = asset.fileName?.trim() || "bot-icon.jpg";
  const hasSupportedExt = /\.(?:png|jpe?g|webp|gif|svg)$/i.test(rawName);
  const filename = hasSupportedExt ? rawName : `${rawName}.jpg`;
  return { filename, contentBase64: asset.base64, previewUri: asset.uri };
}
