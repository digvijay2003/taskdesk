# DRAFT, not submittable yet (repository age and notability, see packaging/README.md). Each desktop-v* release
# ships Taskdesk-darwin-arm64.zip and Taskdesk-darwin-x64.zip (signed with a Developer ID, notarized, stapled) and lists
# them in SHA256SUMS. The version and both sums are set when the first release with one zip per architecture is out.
cask "taskdesk" do
  arch arm: "arm64", intel: "x64"

  version "0.3.62"
  sha256 arm:   "TBD-sha256-of-Taskdesk-darwin-arm64.zip",
         intel: "TBD-sha256-of-Taskdesk-darwin-x64.zip"

  url "https://github.com/dreamshiftdev/dreamshift/releases/download/desktop-v#{version}/Taskdesk-darwin-#{arch}.zip",
      verified: "github.com/dreamshiftdev/dreamshift/"
  name "Dreamshift"
  desc "Background Claude Code agents that work until they are done or need you"
  homepage "https://dreamshift.dev/"

  livecheck do
    url :url
    regex(/^desktop[._-]v?(\d+(?:\.\d+)+)$/i)
    strategy :github_releases
  end

  auto_updates true
  depends_on macos: ">= :monterey"

  app "Taskdesk.app"

  zap trash: [
    "~/Library/Application Support/Taskdesk",
    "~/Library/Preferences/com.electron.taskdesk.plist",
    "~/Library/Saved Application State/com.electron.taskdesk.savedState",
  ]
end
