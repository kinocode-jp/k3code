/**
 * 画面なしの Chrome に渡す GPU の指定。Windows と macOS は GPU で描く（指定しないと
 * SwiftShader が CPU を使い続ける）。GPU の無いサーバーが多い Linux はソフトウェア描画のまま。
 */
export const headlessGpuArg = (platform: NodeJS.Platform) =>
  platform === "win32" || platform === "darwin" ? "--enable-gpu" : "--disable-gpu";
