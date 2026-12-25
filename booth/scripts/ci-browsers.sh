#!/usr/bin/env bash
# Installs Playwright's browsers and their system libraries on a CI runner: ci-browsers.sh <browser>...
#
# Why not `timeout 4m npx playwright install --with-deps` with a retry (25 Dec 2026): on a slow Ubuntu mirror the timeout killed npx,
# but the apt-get it had started as root lived on holding the package lock, so the retry failed at once with "Could not get lock".
# So apt is never stopped from outside (the step's timeout-minutes bounds it), it waits for the lock, and it drops a stalled
# download itself. Only the browser download, which runs as this user and can be stopped cleanly, keeps its own timeout.
set -euo pipefail

sudo tee /etc/apt/apt.conf.d/99-booth-ci >/dev/null <<'CONF'
DPkg::Lock::Timeout "300";
Acquire::http::Timeout "30";
Acquire::https::Timeout "30";
CONF

timeout -k 10 1m npx playwright install-deps "$@" || timeout -k 10 1m npx playwright install-deps "$@"
timeout -k 10 4m npx playwright install "$@" || timeout -k 10 4m npx playwright install "$@"
