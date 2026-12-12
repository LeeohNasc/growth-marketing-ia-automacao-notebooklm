#!/usr/bin/env bash
# Preview TEMPORÁRIO num Vercel Sandbox (projeto sem Git e sem variáveis de produção): Supabase local + dados fictícios.
# uso: VERCEL_TEAM_ID=… VERCEL_PROJECT_ID=… REV=<sha> bash scripts/preview/sandbox-start.sh  (token via proxy/ambiente)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
A=https://api.vercel.com; Q="teamId=${VERCEL_TEAM_ID:?}"
R=$(curl -sf -X POST "$A/v1/sandboxes?$Q" -H 'content-type: application/json' \
  -d "{\"projectId\":\"${VERCEL_PROJECT_ID:?}\",\"runtime\":\"node22\",\"timeout\":${TIMEOUT_MS:-2700000},\"resources\":{\"vcpus\":${VCPUS:-4}},\"ports\":[3000]}")
ID=$(jq -r .sandbox.id <<<"$R"); PUB="https://$(jq -r '.routes[]|select(.port==3000).subdomain' <<<"$R").vercel.run"
echo "{\"id\":\"$ID\",\"pub\":\"$PUB\",\"created\":\"$(date -Iseconds)\",\"vcpus\":$(jq .sandbox.vcpus <<<"$R"),\"timeout\":$(jq .sandbox.timeout <<<"$R")}" > sandbox.json
echo "sandbox $ID $PUB"
B64=$(tar -czf - -C "$HERE" preview-run.sh proxy.cjs fetch-shim.cjs | base64 -w0)
run() { curl -sf -X POST "$A/v1/sandboxes/$ID/cmd?$Q" -H 'content-type: application/json' -d "$1" | jq -r .command.id; }
C=$(run "$(jq -nc --arg s "mkdir -p /vercel/sandbox/files && echo $B64 | base64 -d | tar -xz -C /vercel/sandbox/files" '{command:"bash",args:["-c",$s]}')")
curl -sf "$A/v1/sandboxes/$ID/cmd/$C?$Q&wait=true" | jq -c '{exit:.command.exitCode}'
C=$(run "$(jq -nc --arg p "$PUB" --arg r "$REV" '{command:"bash",args:["/vercel/sandbox/files/preview-run.sh"],sudo:true,env:{PUB:$p,REV:$r}}')")
echo "cmd $C"
curl -sfN "$A/v1/sandboxes/$ID/cmd/$C/logs?$Q" | jq --unbuffered -rj '.data // empty' >> run.log || true
echo "EXIT=$(curl -sf "$A/v1/sandboxes/$ID/cmd/$C?$Q&wait=true" | jq .command.exitCode)" | tee -a run.log
