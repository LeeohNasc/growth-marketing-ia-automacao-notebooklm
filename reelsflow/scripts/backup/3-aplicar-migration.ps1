# CriaFlow - Aplica UMA migration (Gate B) com scripts/rc/aplicar-migration.sh dentro de um contêiner postgres:17.
# SÓ use com autorização explícita para aquela migration e DEPOIS do backup restaurado e validado (1 e 2).
# A conexão é pedida de forma oculta, vai para o contêiner por variável de ambiente (não aparece na linha de comando)
# e é apagada ao final. Transação única: qualquer erro (inclusive deadlock/timeout) desfaz tudo.
#
# Uso (na pasta reelsflow):  powershell -ExecutionPolicy Bypass -File scripts\backup\3-aplicar-migration.ps1 -Numero 19
param([Parameter(Mandatory = $true)][ValidateSet('19', '20', '21', '22', '23', '24')][string]$Numero)
$ErrorActionPreference = 'Stop'
$Repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
docker info *> $null; if ($LASTEXITCODE -ne 0) { throw 'Docker Desktop não está rodando.' }
$ok = Read-Host "Confirma aplicar a migration $Numero em PRODUÇÃO? Digite APLICAR $Numero"
if ($ok -ne "APLICAR $Numero") { throw 'Cancelado.' }
$sec = Read-Host -AsSecureString 'Connection string (Session pooler, com a senha)'
$env:DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
try {
  if ($env:DATABASE_URL -notmatch '^postgres(ql)?://') { throw 'Formato inesperado (esperado postgresql://...).' }
  docker run --rm -e DATABASE_URL -e REPO_ROOT=/repo -v "${Repo}:/repo:ro" postgres:17 `
    bash -c "sed 's/\r$//' /repo/scripts/rc/aplicar-migration.sh > /tmp/a.sh && bash /tmp/a.sh $Numero --registrar"
  if ($LASTEXITCODE -ne 0) { throw "Migration $Numero NÃO aplicada (nada ficou gravado). Copie só a linha 'ERROR:' e me envie." }
  Write-Host "Migration $Numero aplicada e registrada. Me avise antes da próxima."
} finally {
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue; $sec = $null; [GC]::Collect()
}
