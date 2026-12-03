# CriaFlow - Restaura o backup num Supabase LOCAL e ISOLADO (Docker) e gera a prova de integridade.
# Nada é enviado para a internet; a produção não é tocada.
# Saída: <Pasta>\validacao.txt com contagens e hashes (SEM dados pessoais) - é isso que você me envia.
#
# Uso (na pasta reelsflow):  powershell -ExecutionPolicy Bypass -File scripts\backup\2-restaurar-e-validar.ps1 -Pasta "C:\Users\...\CriaFlowBackups\2026..."
param([Parameter(Mandatory = $true)][string]$Pasta)
$ErrorActionPreference = 'Stop'
$CliVersion = '3.5.0'
$Repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
foreach ($f in 'roles.sql', 'schema.sql', 'data.sql', 'history_schema.sql', 'history_data.sql', 'acl.sql', 'SHA256SUMS.txt') {
  if (-not (Test-Path (Join-Path $Pasta $f))) { throw "Falta $f em $Pasta" }
}
# 1) Integridade dos arquivos
Get-Content (Join-Path $Pasta 'SHA256SUMS.txt') | ForEach-Object {
  $h, $n = $_ -split '\s+', 2
  if ((Get-FileHash -Algorithm SHA256 (Join-Path $Pasta $n)).Hash -ne $h) { throw "Hash diferente em $n: arquivo alterado ou corrompido." }
}
# 2) Supabase local isolado (Postgres 17, portas 566xx para não colidir com outro projeto local)
$proj = Join-Path $env:TEMP "criaflow-restore-$(Get-Date -Format 'yyyyMMddHHmmss')"
New-Item -ItemType Directory -Force -Path (Join-Path $proj 'supabase') | Out-Null
@"
project_id = "cfrestore"
[api]
enabled = true
port = 56321
[db]
port = 56322
shadow_port = 56320
major_version = 17
[db.pooler]
enabled = false
port = 56329
[studio]
enabled = false
port = 56323
[local_smtp]
enabled = false
port = 56324
[auth]
enabled = true
site_url = "http://127.0.0.1:3000"
"@ | Set-Content -Encoding utf8 (Join-Path $proj 'supabase\config.toml')
Push-Location $proj
try {
  npx -y "supabase@$CliVersion" start -x 'studio,realtime,edge-runtime,imgproxy,mailpit,vector,logflare,postgres-meta,supavisor'
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao subir o Supabase local.' }
  $db = (docker ps --format '{{.Names}}' | Select-String '^supabase_db_cfrestore$').ToString()
  docker exec $db mkdir -p /restore | Out-Null
  foreach ($f in 'roles.sql', 'schema.sql', 'data.sql', 'history_schema.sql', 'history_data.sql', 'acl.sql') { docker cp (Join-Path $Pasta $f) "${db}:/restore/$f" | Out-Null }
  docker cp (Join-Path $Repo 'scripts\rc\inventario-schema.sql') "${db}:/restore/inventario.sql" | Out-Null
  docker cp (Join-Path $Repo 'scripts\backup\fingerprint-dados.sql') "${db}:/restore/fingerprint.sql" | Out-Null
  # 3) Restauração (transação única; triggers desligados durante a carga de dados, como na documentação oficial)
  docker exec $db psql -U postgres -X -q --single-transaction -v ON_ERROR_STOP=1 -f /restore/roles.sql -f /restore/schema.sql -c 'SET session_replication_role = replica' -f /restore/data.sql
  if ($LASTEXITCODE -ne 0) { throw 'Falha na restauração de roles/schema/dados.' }
  docker exec $db psql -U postgres -X -q --single-transaction -v ON_ERROR_STOP=1 -f /restore/history_schema.sql -f /restore/history_data.sql
  if ($LASTEXITCODE -ne 0) { throw 'Falha na restauração do histórico de migrations.' }
  docker exec $db psql -U postgres -X -q -v ON_ERROR_STOP=1 -f /restore/acl.sql
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao reaplicar permissões/policies.' }
  # 4) Prova (só contagens e hashes)
  $v = Join-Path $Pasta 'validacao.txt'
  '== schema (inventario)' | Set-Content -Encoding utf8 $v
  docker exec $db psql -U postgres -X -At -F ' | ' -f /restore/inventario.sql | Add-Content -Encoding utf8 $v
  '== dados (fingerprint)' | Add-Content -Encoding utf8 $v
  docker exec $db psql -U postgres -X -At -F ' | ' -f /restore/fingerprint.sql | Add-Content -Encoding utf8 $v
  Write-Host "`nValidação gerada: $v  (contém só contagens e hashes - pode me enviar o conteúdo)"
  Get-Content $v
} finally {
  npx -y "supabase@$CliVersion" stop --no-backup | Out-Null
  Pop-Location
  Remove-Item -Recurse -Force $proj -ErrorAction SilentlyContinue
}
