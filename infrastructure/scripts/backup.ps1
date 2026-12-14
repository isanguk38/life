# Life OS 매일 백업 (Windows 작업 스케줄러가 실행). docs/OPERATIONS.md §3
# 저장소 루트의 .env(BACKUP_ENCRYPTION_KEY 등)를 쓰고, backups/ 에 최신 14개만 남긴다.
# 결과는 backups/backup.log 에 쌓인다. 실패하면 종료 코드 1 (작업 스케줄러 '마지막 실행 결과'에 표시).
$ErrorActionPreference = 'Stop'
# node 출력(UTF-8)을 그대로 읽는다. 작업 스케줄러로 실행하면 기본이 콘솔 코드 페이지(CP949)라 한글이 깨진다
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root
New-Item -ItemType Directory -Force -Path (Join-Path $root 'backups') | Out-Null
$log = Join-Path $root 'backups\backup.log'

function Write-Log([string]$text) {
  Add-Content -Path $log -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $text" -Encoding utf8
}

Write-Log '백업 시작'
try {
  # 빌드된 ops 도구를 직접 실행한다 (pnpm 없이도 동작하도록)
  $cli = Join-Path $root 'apps\api\dist\ops\ops-cli.js'
  if (-not (Test-Path $cli)) { throw "ops 도구가 빌드되지 않았습니다: pnpm --filter @life-os/api build" }
  Push-Location (Join-Path $root 'apps\api')
  # PowerShell 5.1은 외부 프로그램의 stderr 줄을 오류로 바꾸므로 이 호출만 Continue, 성공 여부는 종료 코드로 본다
  $ErrorActionPreference = 'Continue'
  try {
    $output = & node node_modules\dotenv-cli\cli.js -e ..\..\.env -- node dist/ops/ops-cli.js backup --keep 14 2>&1
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = 'Stop'
    Pop-Location
  }
  $output | ForEach-Object { Write-Log "  $_" }
  if ($code -ne 0) { throw "ops backup 종료 코드 $code" }
  Write-Log '백업 완료'
} catch {
  Write-Log "백업 실패: $_"
  exit 1
}
