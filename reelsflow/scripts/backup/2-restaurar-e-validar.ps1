# CriaFlow - PASSO 2: restaura o backup num Supabase LOCAL e ISOLADO (Docker) e prova a integridade.
# Nada é enviado para a internet e a produção não é tocada (nenhuma conexão com ela é usada aqui).
# Saídas na pasta do backup: validacao.txt (coleta do banco restaurado) e resultado.txt (comparação com origem.txt).
# Ambos têm SÓ contagens e hashes, sem dados pessoais: é isso que você me envia.
#
# Uso (na pasta reelsflow):
#   powershell -ExecutionPolicy Bypass -File scripts\backup\2-restaurar-e-validar.ps1 -Pasta "C:\Users\...\CriaFlowBackups\<data-hora>"
param([Parameter(Mandatory = $true)][string]$Pasta)
$ErrorActionPreference = 'Stop'
$CliVersion = '3.5.0'
$Repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$Scripts = Join-Path $Repo 'scripts'
$db = 'supabase_db_cfrestore'

function Nativo([string]$etapa, [string]$exe, [string[]]$argumentos) {
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $saida = & $exe @argumentos 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $eap }
  if ($LASTEXITCODE -ne 0) { throw "Falha em '$etapa' (código $LASTEXITCODE):`n$((($saida | Select-Object -Last 20) -join "`n"))" }
  return $saida
}

$Pasta = (Resolve-Path -LiteralPath $Pasta).Path
# Invalida uma aprovação anterior antes de qualquer nova tentativa.
foreach ($f in 'resultado.txt', 'validacao.txt') {
  $antigo = Join-Path $Pasta $f
  if (Test-Path -LiteralPath $antigo) { Remove-Item -LiteralPath $antigo -ErrorAction Stop }
}
$arquivos = 'roles.sql', 'schema.sql', 'data.sql', 'history_schema.sql', 'history_data.sql', 'acl.sql', 'origem.txt'
foreach ($f in ($arquivos + 'SHA256SUMS.txt')) {
  if (-not (Test-Path -LiteralPath (Join-Path $Pasta $f) -PathType Leaf)) { throw "Falta $f em $Pasta" }
}
# 1) Integridade dos arquivos: cada nome esperado precisa aparecer exatamente uma vez.
Write-Host '1/6 conferindo hashes dos arquivos'
$vistos = @{}
foreach ($linha in (Get-Content -LiteralPath (Join-Path $Pasta 'SHA256SUMS.txt'))) {
  if (-not $linha.Trim()) { continue }
  if ($linha -notmatch '^([0-9A-Fa-f]{64})\s+([a-z_.]+)$') { throw 'Linha inválida no manifesto de hashes.' }
  $h = $Matches[1]; $n = $Matches[2]
  if (($n -notin $arquivos) -or $vistos.ContainsKey($n)) { throw "Arquivo inesperado ou duplicado no manifesto: $n" }
  $vistos[$n] = $true
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $Pasta $n)).Hash -ne $h) { throw "Hash diferente em ${n}: arquivo alterado ou corrompido." }
}
if ($vistos.Count -ne $arquivos.Count) { throw 'O manifesto não cobre todos os arquivos do backup.' }
Nativo 'Docker Desktop' 'docker' @('info') | Out-Null
if ((Nativo 'docker ps' 'docker' @('ps', '-a', '--format', '{{.Names}}')) -contains $db) {
  throw "Já existe o contêiner $db (execução anterior interrompida). Rode: npx supabase@$CliVersion stop --no-backup --project-id cfrestore"
}

# 2) Supabase local isolado (Postgres 17, portas 566xx para não colidir com outro projeto local)
$proj = Join-Path $env:TEMP "criaflow-restore-$(Get-Date -Format 'yyyyMMddHHmmss')"
New-Item -ItemType Directory -Force -Path (Join-Path $proj 'supabase') | Out-Null
$toml = @"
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
"@
# UTF-8 SEM BOM (o leitor TOML do CLI não aceita BOM; o Set-Content do PowerShell 5.1 grava BOM).
[IO.File]::WriteAllText((Join-Path $proj 'supabase\config.toml'), $toml, (New-Object Text.UTF8Encoding $false))
Push-Location $proj
try {
  Write-Host '2/6 subindo Supabase local isolado (a primeira vez baixa imagens e demora)'
  Nativo 'supabase start' 'npx' @('-y', "supabase@$CliVersion", 'start', '-x', 'studio,realtime,edge-runtime,imgproxy,mailpit,vector,logflare,postgres-meta,supavisor') | Out-Null
  Nativo 'docker exec' 'docker' @('exec', $db, 'mkdir', '-p', '/restore') | Out-Null
  foreach ($f in 'roles.sql', 'schema.sql', 'data.sql', 'history_schema.sql', 'history_data.sql', 'acl.sql', 'origem.txt') {
    Nativo "copiar $f" 'docker' @('cp', (Join-Path $Pasta $f), "${db}:/restore/$f") | Out-Null
  }
  Nativo 'copiar scripts' 'docker' @('cp', $Scripts, "${db}:/restore/s") | Out-Null
  # 3) Restauração (transação única; triggers desligados durante a carga, como na documentação oficial)
  Write-Host '3/6 restaurando roles, schema e dados (transação única)'
  Nativo 'restauração' 'docker' @('exec', $db, 'psql', '-U', 'postgres', '-X', '-q', '--single-transaction', '-v', 'ON_ERROR_STOP=1',
    '-f', '/restore/roles.sql', '-f', '/restore/schema.sql', '-c', 'SET session_replication_role = replica', '-f', '/restore/data.sql') | Out-Null
  Write-Host '4/6 restaurando histórico de migrations e permissões/policies'
  Nativo 'histórico' 'docker' @('exec', $db, 'psql', '-U', 'postgres', '-X', '-q', '--single-transaction', '-v', 'ON_ERROR_STOP=1',
    '-f', '/restore/history_schema.sql', '-f', '/restore/history_data.sql') | Out-Null
  Nativo 'acl' 'docker' @('exec', $db, 'psql', '-U', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', '/restore/acl.sql') | Out-Null
  # 4) Prova: coleta no banco restaurado e comparação com a coleta feita na produção no momento do backup
  Write-Host '5/6 coletando impressão digital do banco restaurado'
  $sed = 'sed ''s/\r$//'' /restore/s/backup/coletar.sh > /tmp/c.sh && sed ''s/\r$//'' /restore/s/backup/comparar.sh > /tmp/k.sh'
  Nativo 'coleta' 'docker' @('exec', '-e', 'DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres', '-e', 'SCRIPTS=/restore/s', $db,
    'bash', '-c', ($sed + ' && bash /tmp/c.sh /restore/validacao.txt')) | Out-Null
  Nativo 'copiar validacao.txt' 'docker' @('cp', "${db}:/restore/validacao.txt", (Join-Path $Pasta 'validacao.txt')) | Out-Null
  Write-Host '6/6 comparando com a produção (origem.txt)'
  # resultado.txt é gerado DENTRO do contêiner e copiado byte a byte (o console do Windows estragaria os acentos)
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    & docker exec $db bash -c ($sed + ' && bash /tmp/k.sh /restore/origem.txt /restore/validacao.txt > /restore/resultado.txt 2>&1') 2>&1 | Out-Null
    $comparacao = $LASTEXITCODE
  } finally { $ErrorActionPreference = $eap }
  Nativo 'copiar resultado.txt' 'docker' @('cp', "${db}:/restore/resultado.txt", (Join-Path $Pasta 'resultado.txt')) | Out-Null
  Write-Host ''; [IO.File]::ReadAllLines((Join-Path $Pasta 'resultado.txt'), [Text.Encoding]::UTF8) | Write-Host
  if ($comparacao -ne 0) { throw 'Restauração não aprovada. Consulte resultado.txt antes de continuar.' }
  Write-Host "`nEnvie-me o conteúdo de resultado.txt e validacao.txt (pasta $Pasta). Só contagens e hashes."
} finally {
  Write-Host 'Removendo o ambiente local de restauração...'
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  & npx -y "supabase@$CliVersion" stop --no-backup 2>&1 | Out-Null
  $ErrorActionPreference = $eap
  Pop-Location
  Remove-Item -Recurse -Force $proj -ErrorAction SilentlyContinue
}
