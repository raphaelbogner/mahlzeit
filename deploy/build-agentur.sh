#!/usr/bin/env bash
# Build deploy/output-agentur/ for Hostinger Agency hosting. Upload its
# contents to public_html/, see docs/UMZUG-AGENTUR-HOSTING.md.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# build.sh builds both frontends and installs server/vendor/.
"${SCRIPT_DIR}/build.sh"
node "${SCRIPT_DIR}/agentur/bauen.mjs"
