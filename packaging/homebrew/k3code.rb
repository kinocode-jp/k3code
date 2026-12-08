cask "k3code" do
  arch arm: "arm64", intel: "x64"

  version "0.1.0"
  sha256 arm: :no_check, intel: :no_check

  url "https://github.com/kinocode-jp/k3code/releases/download/v#{version}/K3-Code-#{version}-#{arch}.dmg"
  name "K3 Code"
  desc "Open-source T3 Code fork with multi-pane splits, persistent Bots, and Japanese-first UI"
  homepage "https://k3code.kinocode.jp/"

  livecheck do
    url :url
    strategy :github_latest
  end

  app "K3 Code.app"

  zap trash: [
    "~/.k3code",
    "~/Library/Application Support/K3 Code",
    "~/Library/Preferences/jp.kinocode.k3code.plist",
  ]
end
