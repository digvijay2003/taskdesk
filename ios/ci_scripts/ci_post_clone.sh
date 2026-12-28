#!/bin/sh
# Xcode Cloud (the TestFlight build): Dreamshift.xcodeproj is not in the repo (XcodeGen makes it from project.yml), so
# make it here, right after the clone, with the App Store team and bundle id. Xcode Cloud resolves no packages by
# itself: the pinned versions come from ios/Package.resolved (update it when project.yml's packages change).
set -eu
cd "$CI_PRIMARY_REPOSITORY_PATH/ios"
brew install xcodegen >/dev/null
# The 1Password SDK the app runs (pinned and checked against pnpm-lock.yaml).
"$CI_PRIMARY_REPOSITORY_PATH/scripts/onepassword-sdk-ios.sh"
# The Dreamshift network (mesh/mobile built with gomobile and the pinned Go of mesh/go.mod).
"$CI_PRIMARY_REPOSITORY_PATH/scripts/mesh-ios.sh"
# Team and bundle id: the Xcode Cloud product's own (CI_TEAM_ID, CI_BUNDLE_ID); TASKDESK_TEAM and TASKDESK_BUNDLE_ID in
# the workflow's environment override them.
TEAM="${TASKDESK_TEAM:-${CI_TEAM_ID:-}}"
BUNDLE="${TASKDESK_BUNDLE_ID:-${CI_BUNDLE_ID:-}}"
if [ -z "$TEAM" ] || [ -z "$BUNDLE" ]; then echo "Set TASKDESK_TEAM and TASKDESK_BUNDLE_ID in the Xcode Cloud workflow's environment." >&2; exit 1; fi
TASKDESK_TEAM="$TEAM" TASKDESK_BUNDLE_ID="$BUNDLE" TASKDESK_ENTITLEMENTS=Dreamshift/Dreamshift.entitlements TASKDESK_NOTIFY_ENTITLEMENTS=DreamshiftNotify/DreamshiftNotify.entitlements TASKDESK_AUTOFILL_ENTITLEMENTS=DreamshiftAutoFill/DreamshiftAutoFill.entitlements TASKDESK_SHARE_ENTITLEMENTS=DreamshiftShare/DreamshiftShare.entitlements xcodegen generate --quiet
mkdir -p Dreamshift.xcodeproj/project.xcworkspace/xcshareddata/swiftpm
# No packages right now; when project.yml gets one again, commit its Package.resolved next to it.
if [ -f Package.resolved ]; then cp Package.resolved Dreamshift.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved; fi
echo "Dreamshift.xcodeproj made."
