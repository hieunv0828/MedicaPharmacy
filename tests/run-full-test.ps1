# =======================================================================
# MEDICAPHARMACY - FULL RELEASE VERIFICATION RUNNER (full-test)
# -----------------------------------------------------------------------
# Executes ALL automated release gates before building Setup .exe:
#   1. JS Syntax Checks (node -c on all 15 scripts)
#   2. Baseline 38 Quick Test Cases (TC-01 .. TC-38)
#   3. Comprehensive Full Release Frontend Suite (RT-01 .. RT-45)
#   4. Isolated Backend Sandbox, Compile, Security & (opt-in) Data Integrity
#      Note: Stage 4B (DATA-01) is disabled by default; pass -IncludeDataAudit or -DataAuditDir <path>.
# Outputs consolidated report: tests/full-test-report.json
# Exit code: 0 = ALL GREEN (Ready to Release), 1 = RELEASE BLOCKED
# =======================================================================

param(
    [switch]$QuickOnly,
    [switch]$IncludeDataAudit,
    [string]$DataAuditDir = "",
    [switch]$SkipDataAudit
)

$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
$swAll = [System.Diagnostics.Stopwatch]::StartNew()

Write-Host "`n======================================================================" -ForegroundColor Cyan
if ($QuickOnly) {
    Write-Host "   MEDICAPHARMACY - QUICK IMPLEMENT TEST (38 BASELINE CASES)" -ForegroundColor Cyan
} else {
    Write-Host "   MEDICAPHARMACY - FULL RELEASE GATE TEST SUITE (full-test)" -ForegroundColor Cyan
}
Write-Host "======================================================================`n" -ForegroundColor Cyan

$feJson = Join-Path $PSScriptRoot "frontend-test-results.json"
$beJson = Join-Path $PSScriptRoot "backend-test-results.json"
$reportJson = Join-Path $PSScriptRoot "full-test-report.json"

$feMode = if ($QuickOnly) { "--quick" } else { "--full" }
& node (Join-Path $PSScriptRoot "run-frontend-suite.js") $feMode "--out=$feJson"
$feExit = $LASTEXITCODE

$beExit = 0
if (-not $QuickOnly) {
    $beCliArgs = @("-OutJsonPath", $beJson)
    if ($IncludeDataAudit -and -not $SkipDataAudit) { $beCliArgs += "-IncludeDataAudit" }
    if (![string]::IsNullOrEmpty($DataAuditDir)) {
        $beCliArgs += @("-DataAuditDir", $DataAuditDir)
        if (-not ($beCliArgs -contains "-IncludeDataAudit")) { $beCliArgs += "-IncludeDataAudit" }
    }
    if ($SkipDataAudit) { $beCliArgs += "-SkipDataAudit" }
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "test-backend-sandbox.ps1") @beCliArgs
    $beExit = $LASTEXITCODE
}

$swAll.Stop()
$feData = if (Test-Path $feJson) { Get-Content $feJson -Raw -Encoding UTF8 | ConvertFrom-Json } else { $null }
$beData = if ((Test-Path $beJson) -and -not $QuickOnly) { Get-Content $beJson -Raw -Encoding UTF8 | ConvertFrom-Json } else { $null }

$totalPassed = ($feData.passed) + $(if ($beData) { $beData.passed } else { 0 })
$totalFailed = ($feData.failed) + $(if ($beData) { $beData.failed } else { 0 })

$allPassed = ($totalFailed -eq 0 -and $feExit -eq 0 -and $beExit -eq 0)
$report = [PSCustomObject]@{
    mode        = if ($QuickOnly) { "quick" } else { "full-release" }
    timestamp   = (Get-Date).ToString("o")
    durationMs  = $swAll.ElapsedMilliseconds
    totalTests  = ($totalPassed + $totalFailed)
    totalPassed = $totalPassed
    totalFailed = $totalFailed
    readyToRelease = ((-not $QuickOnly) -and $allPassed)
    frontend    = $feData
    backend     = $beData
}

$report | ConvertTo-Json -Depth 6 | Set-Content -Path $reportJson -Encoding UTF8

Write-Host "======================================================================" -ForegroundColor Cyan
if ($report.readyToRelease) {
    Write-Host "   KET QUA CUOI CUNG: PASS ALL ($totalPassed/$($totalPassed + $totalFailed)) - SAN SANG RELEASE!" -ForegroundColor Green
} elseif ($QuickOnly -and $allPassed) {
    Write-Host "   KET QUA QUICK TEST: PASS ALL ($totalPassed/$($totalPassed + $totalFailed)) - CHUA CHAY FULL RELEASE GATE!" -ForegroundColor Green
} else {
    Write-Host "   KET QUA CUOI CUNG: CO $totalFailed LOI / $totalPassed DAT (Tong: $($totalPassed + $totalFailed) tests)" -ForegroundColor Red
    Write-Host "   Chi tiet bao cao: $reportJson" -ForegroundColor Yellow
}
Write-Host "   Thoi gian chay: $([Math]::Round($swAll.Elapsed.TotalSeconds, 2))s" -ForegroundColor Gray
Write-Host "======================================================================`n" -ForegroundColor Cyan

if ($allPassed) { exit 0 } else { exit 1 }
