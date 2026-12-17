#!/usr/bin/env bash
# Ferramentas do backup no runner, com versões fixas e conferência de checksum.
set -Eeuo pipefail
: "${PIN_RCLONE_VERSION:?}" "${PIN_RCLONE_SHA256:?}"
cd "${RUNNER_TEMP:-/tmp}"
curl -fsSLO "https://downloads.rclone.org/$PIN_RCLONE_VERSION/rclone-$PIN_RCLONE_VERSION-linux-amd64.zip"
echo "$PIN_RCLONE_SHA256  rclone-$PIN_RCLONE_VERSION-linux-amd64.zip" | sha256sum -c --quiet
unzip -qo "rclone-$PIN_RCLONE_VERSION-linux-amd64.zip"
sudo install -m 0755 "rclone-$PIN_RCLONE_VERSION-linux-amd64/rclone" /usr/local/bin/rclone
rm -rf rclone-"$PIN_RCLONE_VERSION"-linux-amd64*
command -v psql >/dev/null || { sudo apt-get update -qq && sudo apt-get install -y -qq postgresql-client >/dev/null; }
v="$(command -v rclone) $(rclone version 2>&1 | head -1) · $(psql --version | cut -d' ' -f3) · node $(node -v) · docker $(docker version -f '{{.Server.Version}}') · $(gpg --version | head -1)"; echo "$v"; [[ -n "${GITHUB_ACTIONS:-}" ]] && echo "::notice title=ferramentas::$v"
echo "disco livre: $(df -h "${RUNNER_TEMP:-/tmp}" | awk 'NR==2{print $4}') · CPUs: $(nproc) · RAM: $(free -g | awk '/Mem/{print $2}') GB"
