#!/usr/bin/env bash
# Applies the GitHub settings that need a public repository (or a paid plan): private vulnerability reporting,
# secret scanning with push protection, Dependabot alerts and fixes, and branch protection on master
# (CI must pass, no force pushes). Run it once right after the repository becomes public. Needs `gh` with admin rights.
set -euo pipefail
REPO="${1:-dreamshiftdev/dreamshift}"
R="repos/$REPO"

gh api -X PUT "$R/private-vulnerability-reporting" >/dev/null && echo "✓ private vulnerability reporting"
gh api -X PUT "$R/vulnerability-alerts" >/dev/null && echo "✓ Dependabot alerts"
gh api -X PUT "$R/automated-security-fixes" >/dev/null && echo "✓ Dependabot security fixes"
gh api -X PATCH "$R" \
  -f 'security_and_analysis[secret_scanning][status]=enabled' \
  -f 'security_and_analysis[secret_scanning_push_protection][status]=enabled' >/dev/null && echo "✓ secret scanning and push protection"
gh api -X PUT "$R/branches/master/protection" --input - >/dev/null <<'JSON' && echo "✓ branch protection on master"
{
  "required_status_checks": { "strict": false, "contexts": ["Typecheck, test, build", "Secret scan"] },
  "enforce_admins": false,
  "required_pull_request_reviews": null,
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false
}
JSON
