# CriaFlow - PASSO 1: backup do banco de PRODUÇÃO (somente leitura na produção). Windows PowerShell 5.1 ou 7+.
# Pré-requisitos: Docker Desktop aberto (containers Linux), Node.js 18+ (node e npm), ~3 GB livres (imagens Docker).
# A conexão (com senha) é pedida de forma oculta, fica só na memória deste processo e é apagada ao final.
# NÃO cole a senha nem a conexão no chat, em arquivo do repositório ou em print.
# Saída: %USERPROFILE%\CriaFlowBackups\<data-hora>\ (fora do repositório). CONTÉM DADOS PESSOAIS: guarde em local seguro.
#
# Uso (na pasta reelsflow do repositório):
#   powershell -ExecutionPolicy Bypass -File scripts\backup\1-backup-producao.ps1
$ErrorActionPreference = 'Stop'
$CliVersion = '3.5.0'   # versão do Supabase CLI usada e testada no procedimento
$Repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$Scripts = Join-Path $Repo 'scripts'
$script:url = $null; $script:senha = $null

function Ocultar([string]$t) {
  if ($script:url) { $t = $t.Replace($script:url, '<conexao>') }
  if ($script:senha) { $t = $t.Replace($script:senha, '***') }
  return $t
}
# Roda um programa externo sem que avisos no stderr derrubem o PowerShell 5.1; em erro, mostra a saída SEM a conexão.
function Nativo([string]$etapa, [string]$exe, [string[]]$argumentos) {
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $saida = & $exe @argumentos 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $eap }
  if ($LASTEXITCODE -ne 0) { throw "Falha em '$etapa' (código $LASTEXITCODE):`n$(Ocultar (($saida | Select-Object -Last 15) -join "`n"))" }
  return $saida
}
# Roda um script bash do repositório num contêiner postgres:17 (psql 17), com a conexão por variável de ambiente.
function NoConteiner([string]$etapa, [string]$cmd) {
  Nativo $etapa 'docker' @('run', '--rm', '-e', 'DATABASE_URL', '-e', 'SCRIPTS=/s', '-v', "${Scripts}:/s:ro", '-v', "${out}:/out", 'postgres:17', 'bash', '-c', $cmd)
}

# 0) Pré-requisitos
foreach ($cmd in 'docker', 'npm', 'node') { if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "Falta '$cmd' no PATH." } }
$nodeMajor = [int]((Nativo 'node' 'node' @('-v')) -replace '^v(\d+).*', '$1')
if ($nodeMajor -lt 18) { throw "Node.js 18+ necessário (encontrado v$nodeMajor)." }
Nativo 'Docker Desktop' 'docker' @('info') | Out-Null
Write-Host 'Baixando imagem postgres:17 (só na primeira vez)...'; Nativo 'docker pull' 'docker' @('pull', '-q', 'postgres:17') | Out-Null
# Supabase CLI numa pasta própria e chamado via node.exe (NUNCA via npx.cmd): assim a conexão não passa pelo cmd.exe,
# que interpretaria & ^ | % de uma senha.
$cliDir = Join-Path $env:LOCALAPPDATA "CriaFlow\supabase-cli-$CliVersion"
$cliJs = Join-Path $cliDir 'node_modules\supabase\dist\supabase.js'
if (-not (Test-Path $cliJs)) {
  Write-Host "Instalando Supabase CLI $CliVersion em $cliDir (só na primeira vez)..."
  Nativo 'instalar Supabase CLI' 'npm' @('install', '--prefix', $cliDir, '--no-save', '--no-audit', '--no-fund', "supabase@$CliVersion") | Out-Null
}
Nativo 'Supabase CLI' 'node' @($cliJs, '--version') | Out-Null

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$out = Join-Path $env:USERPROFILE "CriaFlowBackups\$stamp"
if ($out.StartsWith($Repo, [StringComparison]::OrdinalIgnoreCase)) { throw 'A pasta de backup não pode ficar dentro do repositório.' }

Write-Host 'Cole a connection string do Supabase (Connect > Session pooler, porta 5432), com a senha. Ela não será exibida.'
$sec = Read-Host -AsSecureString 'Connection string'
$script:url = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
$sec = $null
try {
  if ($script:url -notmatch '^postgres(ql)?://([^:/@]+):(.+)@([^@/]+)/([^@/?]+)(\?.*)?$') {
    throw 'Formato inesperado. Esperado: postgresql://postgres.<ref>:<senha>@<host>:5432/postgres. Se a senha tiver @ # / ? : ou espaço, codifique (@ = %40, # = %23, / = %2F, ? = %3F, : = %3A).'
  }
  $script:senha = $Matches[3]
  if ($script:senha -match '[@#/?:\s"]') { throw 'A senha contém caractere que quebra a URL (@ # / ? : " espaço). Codifique-o (@ = %40, # = %23, / = %2F, ? = %3F, : = %3A, " = %22).' }
  $env:DATABASE_URL = $script:url
  New-Item -ItemType Directory -Force -Path $out | Out-Null
  Push-Location $out
  try {
    # (aspas simples: o PowerShell não interpreta o $; ''x'' = aspa simples literal; remove CR caso o clone seja Windows)
    $sedC = 'sed ''s/\r$//'' /s/backup/coletar.sh > /tmp/c.sh && sed ''s/\r$//'' /s/backup/comparar.sh > /tmp/k.sh'
    Write-Host '1/5 impressão digital ANTES do dump (só leitura)'
    NoConteiner 'coleta antes' ($sedC + ' && bash /tmp/c.sh /out/origem-antes.txt') | Out-Null
    # (texto separado por espaço em vez de arrays aninhados: o PowerShell "achata" array de 1 elemento)
    $dumps = 'roles.sql --role-only', 'schema.sql', 'data.sql --use-copy --data-only -x storage.buckets_vectors -x storage.vector_indexes'
    Write-Host '2/5 dump (roles, schema, dados) - a primeira vez baixa a imagem do Supabase e demora'
    foreach ($linha in $dumps) {
      $d = [string[]]($linha -split ' ')
      Write-Host "     $($d[0])"
      Nativo "dump $($d[0])" 'node' ([string[]]@($cliJs, 'db', 'dump', '--db-url', $script:url, '-f') + $d) | Out-Null
    }
    Write-Host '3/5 impressão digital DEPOIS do dump e conferência (garante que ninguém escreveu durante o dump)'
    NoConteiner 'coleta depois' ($sedC + ' && bash /tmp/c.sh /out/origem.txt') | Out-Null
    $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    $cmp = & docker run --rm -v "${Scripts}:/s:ro" -v "${out}:/out" postgres:17 bash -c ($sedC + ' && bash /tmp/k.sh /out/origem-antes.txt /out/origem.txt') 2>&1 | ForEach-Object { "$_" }
    $codigo = $LASTEXITCODE; $ErrorActionPreference = $eap
    if ($codigo -ne 0) { $cmp | Write-Host; throw 'Houve escrita na produção durante o dump (veja acima). Nada foi alterado; rode o script de novo.' }
    Write-Host '4/5 histórico de migrations e permissões/policies (acl.sql)'
    Nativo 'dump history_schema.sql' 'node' @($cliJs, 'db', 'dump', '--db-url', $script:url, '-f', 'history_schema.sql', '--schema', 'supabase_migrations') | Out-Null
    Nativo 'dump history_data.sql' 'node' @($cliJs, 'db', 'dump', '--db-url', $script:url, '-f', 'history_data.sql', '--use-copy', '--data-only', '--schema', 'supabase_migrations') | Out-Null
    # O dump padrão não preserva grants de anon/authenticated nem policies do Storage: exporta-os à parte (só DDL).
    NoConteiner 'acl.sql' 'psql $DATABASE_URL -X -At -v ON_ERROR_STOP=1 -f /s/backup/exportar-acl.sql -o /out/acl.sql' | Out-Null
    Write-Host '5/5 hashes dos arquivos'
    foreach ($f in 'roles.sql', 'schema.sql', 'data.sql', 'history_schema.sql', 'history_data.sql', 'acl.sql', 'origem.txt') {
      if (-not (Test-Path $f) -or (Get-Item $f).Length -eq 0) { throw "Arquivo $f ausente ou vazio." }
    }
    Get-ChildItem *.sql, origem.txt | Get-FileHash -Algorithm SHA256 | ForEach-Object { "$($_.Hash)  $(Split-Path -Leaf $_.Path)" } | Set-Content -Encoding ascii 'SHA256SUMS.txt'
  } finally { Pop-Location }
} finally {
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  $script:url = $null; $script:senha = $null; [GC]::Collect()
}

Write-Host "`nBackup concluído em: $out"
Get-ChildItem $out | Select-Object Name, Length | Format-Table -AutoSize
Write-Host 'Próximo passo (mesma pasta reelsflow):'
Write-Host "  powershell -ExecutionPolicy Bypass -File scripts\backup\2-restaurar-e-validar.ps1 -Pasta `"$out`""
