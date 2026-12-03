# CriaFlow - Backup do banco de PRODUÇÃO (somente leitura na produção). Windows / PowerShell 5+ ou 7.
# Pré-requisitos: Docker Desktop aberto; Node.js 18+ (para `npx supabase`).
# A conexão (com senha) é pedida de forma oculta e só existe na memória deste processo.
# NÃO cole a senha nem a conexão no chat, em arquivo do repositório ou em print.
# Saída: %USERPROFILE%\CriaFlowBackups\<data-hora>\ (fora do repositório). Contém DADOS PESSOAIS: guarde em local seguro.
#
# Uso (na pasta reelsflow do repositório):   powershell -ExecutionPolicy Bypass -File scripts\backup\1-backup-producao.ps1
$ErrorActionPreference = 'Stop'
$CliVersion = '3.5.0'   # versão do Supabase CLI usada e testada no procedimento
$Repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)

foreach ($cmd in 'docker', 'npx') { if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "Falta '$cmd' no PATH." } }
docker info *> $null; if ($LASTEXITCODE -ne 0) { throw 'Docker Desktop não está rodando.' }

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$out = Join-Path $env:USERPROFILE "CriaFlowBackups\$stamp"
if ($out.StartsWith($Repo, [StringComparison]::OrdinalIgnoreCase)) { throw 'A pasta de backup não pode ficar dentro do repositório.' }
New-Item -ItemType Directory -Force -Path $out | Out-Null

Write-Host 'Cole a connection string do Supabase (Connect > Session pooler), com a senha. Ela não será exibida.'
$sec = Read-Host -AsSecureString 'Connection string'
$url = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
if ($url -notmatch '^postgres(ql)?://') { throw 'Formato inesperado (esperado postgresql://...).' }

try {
  Push-Location $out
  $dumps = @(
    @('-f', 'roles.sql', '--role-only'),
    @('-f', 'schema.sql'),
    @('-f', 'data.sql', '--use-copy', '--data-only', '-x', 'storage.buckets_vectors', '-x', 'storage.vector_indexes'),
    @('-f', 'history_schema.sql', '--schema', 'supabase_migrations'),
    @('-f', 'history_data.sql', '--use-copy', '--data-only', '--schema', 'supabase_migrations')
  )
  foreach ($d in $dumps) {
    Write-Host "dump: $($d[1])"
    npx -y "supabase@$CliVersion" db dump --db-url $url @d 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Falha no dump de $($d[1]) (a mensagem foi omitida para não expor a conexão; rode de novo)." }
  }
  # Permissões e policies do Storage (só DDL, sem dados) - o dump padrão não as preserva.
  Write-Host 'exportando permissões e policies (acl.sql)'
  Get-Content -Raw (Join-Path $Repo 'scripts\backup\exportar-acl.sql') |
    docker run --rm -i postgres:17 psql $url -X -At -f - | Set-Content -Encoding utf8 'acl.sql'
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao exportar acl.sql.' }
  Get-ChildItem *.sql | Get-FileHash -Algorithm SHA256 | ForEach-Object { "$($_.Hash)  $(Split-Path -Leaf $_.Path)" } | Set-Content -Encoding ascii 'SHA256SUMS.txt'
} finally {
  Pop-Location
  $url = $null; $sec = $null; [GC]::Collect()
}

Write-Host "`nBackup em: $out"
Get-ChildItem $out | Select-Object Name, Length | Format-Table -AutoSize
Write-Host 'Próximo passo: scripts\backup\2-restaurar-e-validar.ps1 -Pasta "<pasta acima>"'
Write-Host 'Pode me enviar SOMENTE a hora em que terminou e a tabela de nomes/tamanhos acima (sem conteúdo dos arquivos).'
