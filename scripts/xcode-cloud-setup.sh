#!/bin/sh
# One time, on a Mac with Xcode: makes the App Store project (your team and bundle id: TASKDESK_TEAM and TASKDESK_BUNDLE_ID) and opens it, so
# Xcode Cloud can be set up (Integrate › Create Workflow…). Xcode Cloud itself then makes the project on each build
# (ios/ci_scripts/ci_post_clone.sh). Needs xcodegen (brew install xcodegen).
set -eu
cd "$(dirname "$0")/../ios"
"$(git rev-parse --show-toplevel)/scripts/onepassword-sdk-ios.sh"  # the 1Password SDK the app bundles
"$(git rev-parse --show-toplevel)/scripts/mesh-ios.sh"  # the Dreamshift network (gomobile, pinned Go)
: "${TASKDESK_TEAM:?Set TASKDESK_TEAM (your Apple team id)}" "${TASKDESK_BUNDLE_ID:?Set TASKDESK_BUNDLE_ID (the bundle id of the app)}"
TASKDESK_ENTITLEMENTS=Dreamshift/Dreamshift.entitlements TASKDESK_NOTIFY_ENTITLEMENTS=DreamshiftNotify/DreamshiftNotify.entitlements TASKDESK_AUTOFILL_ENTITLEMENTS=DreamshiftAutoFill/DreamshiftAutoFill.entitlements TASKDESK_SHARE_ENTITLEMENTS=DreamshiftShare/DreamshiftShare.entitlements xcodegen generate --quiet
open Dreamshift.xcodeproj
