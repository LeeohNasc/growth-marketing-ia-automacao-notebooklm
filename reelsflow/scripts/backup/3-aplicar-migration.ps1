# CriaFlow - PASSO 3 (Gate B): aplica UMA migration em PRODUÇÃO com scripts/rc/aplicar-migration.sh num contêiner postgres:17.
# SÓ use com autorização explícita para AQUELA migration e com backup APROVADO (passos 1 e 2) de no máximo 24 h.
# Transação única: qualquer erro (inclusive deadlock/timeout) desfaz tudo. Recusa fora de ordem e reaplicação.
# A conexão é pedida de forma oculta, vai ao contêiner por variável de ambiente (não aparece na linha de comando) e é apagada.
#
# Uso (na pasta reelsflow):
#   powershell -ExecutionPolicy Bypass -File scripts\backup\3-aplicar-migration.ps1 -Numero 19 -Backup "C:\Users\...\CriaFlowBackups\<data-hora>"
param(
  [Parameter(Mandatory = $true)][ValidateSet('19', '20', '21', '22', '23', '24')][string]$Numero,
  [Parameter(Mandatory = $true)][string]$Backup
)
$ErrorActionPreference = 'Stop'
$Repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$script:url = $null

# Backup aprovado e recente
$res = Join-Path $Backup 'resultado.txt'; $ori = Join-Path $Backup 'origem.txt'
if (-not (Test-Path $res) -or -not (Select-String -Quiet -SimpleMatch 'RESULTADO: APROVADO' $res)) { throw 'Backup sem resultado APROVADO (rode os passos 1 e 2).' }
if (((Get-Date) - (Get-Item $ori).LastWriteTime).TotalHours -gt 24) { throw 'Backup com mais de 24 h: faça um novo (passos 1 e 2) antes de aplicar.' }

$eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
docker info 2>&1 | Out-Null; $dockerOk = ($LASTEXITCODE -eq 0); $ErrorActionPreference = $eap
if (-not $dockerOk) { throw 'Docker Desktop não está rodando.' }

$ok = Read-Host "Confirma aplicar a migration $Numero em PRODUCAO? Digite exatamente: APLICAR $Numero"
if ($ok -ne "APLICAR $Numero") { throw 'Cancelado. Nada foi feito.' }
$sec = Read-Host -AsSecureString 'Connection string (Session pooler, com a senha)'
$script:url = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)); $sec = $null
try {
  if ($script:url -notmatch '^postgres(ql)?://[^:/@]+:[^@]+@[^@/]+/[^@/?]+(\?.*)?$') { throw 'Formato inesperado (esperado postgresql://...; senha com @ # / ? : codificada).' }
  $env:DATABASE_URL = $script:url
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $saida = & docker run --rm -e DATABASE_URL -e REPO_ROOT=/repo -v "${Repo}:/repo:ro" postgres:17 `
    bash -c ('sed ''s/\r$//'' /repo/scripts/rc/aplicar-migration.sh > /tmp/a.sh && bash /tmp/a.sh ' + $Numero + ' --registrar') 2>&1 | ForEach-Object { "$_" }
  $codigo = $LASTEXITCODE; $ErrorActionPreference = $eap
  $saida | Where-Object { $_ -notmatch '^(psql:.*)?NOTICE:' } | ForEach-Object { $_.Replace($script:url, '<conexao>') } | Write-Host
  if ($codigo -ne 0) { throw "Migration $Numero NÃO aplicada (nada ficou gravado). Envie-me só as linhas com ERROR acima." }
  Write-Host "Migration $Numero aplicada e registrada. Não aplique a próxima: me avise para eu conferir a produção (leitura)."
} finally {
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue; $script:url = $null; [GC]::Collect()
}
