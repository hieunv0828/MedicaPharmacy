# =======================================================================
# MEDICAPHARMACY - ISOLATED BACKEND SANDBOX & REAL-DATA AUDIT SUITE
# -----------------------------------------------------------------------
# - NEVER writes/modifies live data/*.json or touches any existing running server.
# - Stage 4B (DATA-01) is opt-in only (-IncludeDataAudit / -DataAuditDir) & read-only snapshot copy.
# - Dynamically derives repo root & binds a free ephemeral port.
# - Verifies sandbox server ownership via unique sandbox marker before POST.
# - Tests raw TCP Path Traversal, direct /data/ HTTP exposure, full CORS,
#   409/shrink guard, year-partition cleanup, crash recovery & concurrency.
# =======================================================================

param(
    [string]$OutJsonPath = "",
    [switch]$IncludeDataAudit,
    [string]$DataAuditDir = "",
    [switch]$SkipDataAudit
)

$ErrorActionPreference = "Stop"
[System.Net.WebRequest]::DefaultWebProxy = $null
$ProgressPreference = 'SilentlyContinue'

$root = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrEmpty($OutJsonPath)) {
    $OutJsonPath = Join-Path $PSScriptRoot "backend-test-results.json"
}

function Get-FreeTcpPort {
    $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, 0)
    $listener.Start()
    $port = ([System.Net.IPEndPoint]$listener.LocalEndpoint).Port
    $listener.Stop()
    return $port
}

$sandboxPort = Get-FreeTcpPort
$baseUrl = "http://127.0.0.1:$sandboxPort"
$sandboxId = "SANDBOX_" + [Guid]::NewGuid().ToString("N").Substring(0, 10)
$sandboxDir = Join-Path $env:TEMP ("MedicaSandbox_" + $sandboxId)
$results = @()
$totalPassed = 0
$totalFailed = 0
$sandboxProc = $null

function Run-BackendTest {
    param(
        [string]$Id,
        [string]$Name,
        [scriptblock]$Block
    )
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $status = "PASS"
    $errMsg = ""
    try {
        & $Block
    } catch {
        $status = "FAIL"
        $errMsg = $_.Exception.Message
    }
    $sw.Stop()
    $ms = $sw.ElapsedMilliseconds
    $global:results += [PSCustomObject]@{
        id         = $Id
        name       = $Name
        status     = $status
        durationMs = $ms
        error      = $errMsg
    }
    if ($status -eq "PASS") {
        $global:totalPassed++
        Write-Host "  [PASS] ${Id}: $Name (${ms}ms)" -ForegroundColor Green
    } else {
        $global:totalFailed++
        Write-Host "  [FAIL] ${Id}: $Name (${ms}ms)" -ForegroundColor Red
        Write-Host "         -> $errMsg" -ForegroundColor Yellow
    }
}

function Invoke-HttpRaw {
    param(
        [string]$Url,
        [string]$Method = "GET",
        [string]$Body = $null,
        [hashtable]$Headers = @{},
        [int]$TimeoutSec = 10
    )
    $req = [System.Net.HttpWebRequest]::Create($Url)
    $req.Method = $Method
    $req.Proxy = $null
    $req.Timeout = $TimeoutSec * 1000
    foreach ($k in $Headers.Keys) {
        $req.Headers.Add($k, $Headers[$k])
    }
    if ($Method -eq "POST" -or $Method -eq "PUT") {
        $req.ContentType = "application/json; charset=utf-8"
        if (![string]::IsNullOrEmpty($Body)) {
            $bytes = [System.Text.Encoding]::UTF8.GetBytes($Body)
            $req.ContentLength = $bytes.Length
            $stream = $req.GetRequestStream()
            $stream.Write($bytes, 0, $bytes.Length)
            $stream.Close()
        } else {
            $req.ContentLength = 0
        }
    }
    try {
        $resp = $req.GetResponse()
        $code = [int]$resp.StatusCode
        $sr = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
        $content = $sr.ReadToEnd()
        $respHeaders = $resp.Headers
        $resp.Close()
        return [PSCustomObject]@{ StatusCode = $code; Content = $content; Headers = $respHeaders }
    } catch [System.Net.WebException] {
        $resp = $_.Exception.Response
        if ($null -eq $resp) { throw $_ }
        $code = [int]$resp.StatusCode
        $sr = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
        $content = $sr.ReadToEnd()
        $respHeaders = $resp.Headers
        $resp.Close()
        return [PSCustomObject]@{ StatusCode = $code; Content = $content; Headers = $respHeaders }
    }
}

function Send-RawSocketHttpRequest {
    param(
        [string]$HostName = "127.0.0.1",
        [int]$Port,
        [string]$RawRequestText
    )
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $client.ReceiveTimeout = 5000
        $client.SendTimeout = 5000
        $client.Connect($HostName, $Port)
        $stream = $client.GetStream()
        $reqBytes = [System.Text.Encoding]::ASCII.GetBytes($RawRequestText)
        $stream.Write($reqBytes, 0, $reqBytes.Length)
        $stream.Flush()

        $ms = New-Object System.IO.MemoryStream
        $buf = New-Object byte[] 4096
        while (($read = $stream.Read($buf, 0, $buf.Length)) -gt 0) {
            $ms.Write($buf, 0, $read)
        }
        $rawResp = [System.Text.Encoding]::UTF8.GetString($ms.ToArray())
        $firstLine = ($rawResp -split "`r?`n")[0]
        $statusCode = 0
        if ($firstLine -match "HTTP/\S+\s+(\d{3})") {
            $statusCode = [int]$Matches[1]
        }
        return [PSCustomObject]@{ StatusCode = $statusCode; RawResponse = $rawResp }
    } finally {
        $client.Close()
    }
}

function Assert-SandboxOwnership {
    param([int]$Port, [string]$ExpectedMarker)
    $dbCheck = Invoke-HttpRaw -Url "http://127.0.0.1:$Port/api/database" -TimeoutSec 5
    if ($dbCheck.StatusCode -ne 200) { throw "Khong kiem tra duoc danh tinh sandbox server" }
    $markerValue = $null
    try {
        $json = $dbCheck.Content | ConvertFrom-Json
        $markerValue = $json.settings.sandboxMarker
    } catch {
        # Fallback if a corrupt-recovery test (e.g. BK-07) intentionally leaves another collection invalid JSON
        if ($dbCheck.Content -match '"sandboxMarker"\s*:\s*"([^"]+)"') {
            $markerValue = $Matches[1]
        }
    }
    if ($markerValue -ne $ExpectedMarker) {
        throw "CANH BAO AN TOAN: Dich vu tren cong $Port khong phai sandbox duoc tao boi phien test nay (marker=$markerValue)!"
    }
}

function Apply-RequiredPatch {
    param(
        [string]$Text,
        [string]$Pattern,
        [string]$Replacement,
        [string]$Label
    )
    if (!([regex]::IsMatch($Text, $Pattern))) {
        throw "Sandbox patch failed ($Label): pattern '$Pattern' khong khop trong server/MedicaServer.cs"
    }
    return [regex]::Replace($Text, $Pattern, $Replacement)
}

function Start-SandboxServer {
    param([string]$ExePath, [string]$WorkDir, [int]$Port, [string]$ExpectedMarker = "")
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $ExePath
    $psi.Arguments = "--no-ngrok"
    $psi.WorkingDirectory = $WorkDir
    $psi.UseShellExecute = $false
    $proc = [System.Diagnostics.Process]::Start($psi)

    $lastErr = ""
    $deadline = (Get-Date).AddSeconds(10)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 250
        if ($proc.HasExited) {
            $diag = ""
            foreach ($f in @("startup_err.txt", "server_err.txt", "migrate_err.txt", "save_err.txt")) {
                $fp = Join-Path $WorkDir $f
                if (Test-Path $fp) { $diag += "[$f]: " + (Get-Content $fp -Raw) + "`n" }
            }
            throw "Sandbox server exited early (code $($proc.ExitCode)). $diag"
        }
        try {
            $r = Invoke-HttpRaw -Url "http://127.0.0.1:$Port/api/status" -TimeoutSec 2
            if ($r.StatusCode -eq 200) {
                if (![string]::IsNullOrEmpty($ExpectedMarker)) {
                    Assert-SandboxOwnership -Port $Port -ExpectedMarker $ExpectedMarker
                }
                return $proc
            }
            $lastErr = "HTTP $($r.StatusCode)"
        } catch {
            $lastErr = $_.Exception.Message
        }
    }
    throw "Sandbox server did not start on port $Port within 10s (lastErr=$lastErr)"
}

function Stop-SandboxServer {
    param($Proc)
    if ($null -ne $Proc) {
        try {
            if (!$Proc.HasExited) {
                $Proc.Kill()
                $Proc.WaitForExit(3000) | Out-Null
            }
        } catch {}
    }
    Start-Sleep -Milliseconds 300
}

Write-Host "`n=== Stage 4: Isolated Backend Sandbox & Installer Suite (Port: $sandboxPort) ===" -ForegroundColor Cyan

try {
    New-Item -ItemType Directory -Path $sandboxDir -Force | Out-Null
    $sandboxData = Join-Path $sandboxDir "data"
    New-Item -ItemType Directory -Path $sandboxData -Force | Out-Null
    $sentinelFile = Join-Path $sandboxDir "outside_secret.txt"
    Set-Content -Path $sentinelFile -Value "SENSITIVE_OUTSIDE_WEBROOT" -Encoding ASCII

    $sandboxWebRoot = Join-Path $sandboxDir "webroot"
    $sandboxWebData = Join-Path $sandboxWebRoot "data"
    New-Item -ItemType Directory -Path $sandboxWebRoot -Force | Out-Null
    New-Item -ItemType Directory -Path $sandboxWebData -Force | Out-Null

    Copy-Item (Join-Path $root "index.html") (Join-Path $sandboxWebRoot "index.html") -Force
    New-Item -ItemType Directory -Path (Join-Path $sandboxWebRoot "vendor") -Force | Out-Null
    if (Test-Path (Join-Path $root "vendor\tailwind.js")) {
        Copy-Item (Join-Path $root "vendor\tailwind.js") (Join-Path $sandboxWebRoot "vendor\tailwind.js") -Force
    }

    $csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
    if (!(Test-Path $csc)) { $csc = "C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe" }

    $serverSrc = Get-Content (Join-Path $root "server\MedicaServer.cs") -Raw -Encoding UTF8
    $patchedSrc = $serverSrc
    $patchedSrc = Apply-RequiredPatch $patchedSrc "if \(otherCount > 0\)" "if (false)" "SkipOtherInstanceCheck"
    $patchedSrc = Apply-RequiredPatch $patchedSrc "private int _activePort = 80;" "private int _activePort = $sandboxPort;" "DefaultPort"
    $patchedSrc = Apply-RequiredPatch $patchedSrc "TryBindPort\(80\)" "TryBindPort($sandboxPort)" "BindPrimaryPort"
    $patchedSrc = Apply-RequiredPatch $patchedSrc "TryBindPort\(8080\)" "TryBindPort($sandboxPort)" "BindFallbackPort"
    $patchedSrc = Apply-RequiredPatch $patchedSrc "Program\.OpenBrowser\(openUrl\);" "// suppressed in sandbox" "SuppressOpenBrowser"
    $patchedSrc = Apply-RequiredPatch $patchedSrc "try \{ InitTrayIcon\(\); \} catch \{ \}" "// tray icon suppressed in sandbox" "SuppressTrayIcon"
    $patchedServerCs = Join-Path $sandboxDir "MedicaServerSandbox.cs"
    Set-Content -Path $patchedServerCs -Value $patchedSrc -Encoding UTF8
    $sandboxExe = Join-Path $sandboxWebRoot "MedicaServerSandbox.exe"

    # BK-01: Compile check for BOTH MedicaServer.cs (unpatched) and MedicaInstaller.cs
    Run-BackendTest "BK-01" "Compile check: server/MedicaServer.cs & installer/MedicaInstaller.cs bien dich sach bang csc.exe" {
        if (!(Test-Path $csc)) { throw "Khong tim thay csc.exe" }
        $tmpSrvExe = Join-Path $sandboxDir "CompileCheckServer.exe"
        $out1 = & $csc /target:winexe /platform:anycpu /out:$tmpSrvExe (Join-Path $root "server\MedicaServer.cs") (Join-Path $root "server\LicenseManager.cs") /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.dll /r:System.Web.Extensions.dll 2>&1
        if ($LASTEXITCODE -ne 0) { throw "MedicaServer.cs compile failed: $out1" }

        $tmpInstExe = Join-Path $sandboxDir "CompileCheckInstaller.exe"
        $out2 = & $csc /target:winexe /platform:anycpu /out:$tmpInstExe (Join-Path $root "installer\MedicaInstaller.cs") /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll 2>&1
        if ($LASTEXITCODE -ne 0) { throw "MedicaInstaller.cs compile failed: $out2" }

        $out3 = & $csc /target:winexe /platform:anycpu /out:$sandboxExe $patchedServerCs (Join-Path $root "server\LicenseManager.cs") /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.dll /r:System.Web.Extensions.dll 2>&1
        if ($LASTEXITCODE -ne 0) { throw "Sandbox server compile failed: $out3" }
    }

    # Seed isolated sandbox data (30 medicines, 30 orders across 2025 & 2026) using UTF-8 without BOM
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    $meds = 1..30 | ForEach-Object { @{ id = "SP$_"; name = "Thuoc Test $_"; stockUnits = 100; costPrice = 10000 } }
    $ords = 1..25 | ForEach-Object { @{ id = "HD261125-$_"; createdAt = "2026-11-25T10:00:00+07:00"; totalAmount = 50000; items = @() } }
    $ords25 = 1..5 | ForEach-Object { @{ id = "HD251201-$_"; createdAt = "2025-12-01T10:00:00+07:00"; totalAmount = 50000; items = @() } }
    [System.IO.File]::WriteAllText((Join-Path $sandboxWebData "settings.json"), "{`"pharmacyName`":`"Sandbox GPP`",`"printFormat`":`"k80`",`"sandboxMarker`":`"$sandboxId`"}", $utf8NoBom)
    [System.IO.File]::WriteAllText((Join-Path $sandboxWebData "medicines.json"), ($meds | ConvertTo-Json -Compress), $utf8NoBom)
    [System.IO.File]::WriteAllText((Join-Path $sandboxWebData "suppliers.json"), '[{"id":"NCC01","name":"NCC Test"}]', $utf8NoBom)
    [System.IO.File]::WriteAllText((Join-Path $sandboxWebData "customers.json"), '[{"id":"KH01","name":"Khach Test","phone":"0901234567"}]', $utf8NoBom)
    [System.IO.File]::WriteAllText((Join-Path $sandboxWebData "orders_2026.json"), ($ords | ConvertTo-Json -Compress), $utf8NoBom)
    [System.IO.File]::WriteAllText((Join-Path $sandboxWebData "orders_2025.json"), ($ords25 | ConvertTo-Json -Compress), $utf8NoBom)
    [System.IO.File]::WriteAllText((Join-Path $sandboxWebData "stockin_2026.json"), '[]', $utf8NoBom)
    [System.IO.File]::WriteAllText((Join-Path $sandboxWebData "vouchers_2026.json"), '[]', $utf8NoBom)
    [System.IO.File]::WriteAllText((Join-Path $sandboxWebData "returns_2026.json"), '[]', $utf8NoBom)
    [System.IO.File]::WriteAllText((Join-Path $sandboxWebData "audit_log.json"), '[]', $utf8NoBom)
    [System.IO.File]::WriteAllText((Join-Path $sandboxWebData "settings_history.json"), '[]', $utf8NoBom)

    if (Test-Path $sandboxExe) {
        $sandboxProc = Start-SandboxServer -ExePath $sandboxExe -WorkDir $sandboxWebRoot -Port $sandboxPort -ExpectedMarker $sandboxId

        Run-BackendTest "BK-02" "Endpoints co ban: GET /, /api/status, /api/database/status, /api/database tra ve 200 OK" {
            $r1 = Invoke-HttpRaw "$baseUrl/"
            if ($r1.StatusCode -ne 200) { throw "GET / status $($r1.StatusCode)" }
            $r2 = Invoke-HttpRaw "$baseUrl/api/status"
            if ($r2.StatusCode -ne 200) { throw "GET /api/status status $($r2.StatusCode)" }
            $j2 = $r2.Content | ConvertFrom-Json
            if ($j2.status -ne "online") { throw "Status not online" }
            $rStatus = Invoke-HttpRaw "$baseUrl/api/database/status"
            if ($rStatus.StatusCode -ne 200) { throw "GET /api/database/status status $($rStatus.StatusCode)" }
            $jStatus = $rStatus.Content | ConvertFrom-Json
            if ($null -eq $jStatus.version -or [string]::IsNullOrEmpty([string]$jStatus.lastUpdated)) {
                throw "/api/database/status thieu version/lastUpdated: $($rStatus.Content)"
            }
            $r3 = Invoke-HttpRaw "$baseUrl/api/database"
            if ($r3.StatusCode -ne 200) { throw "GET /api/database status $($r3.StatusCode)" }
            $j3 = $r3.Content | ConvertFrom-Json
            if ($j3.medicines.Count -ne 30 -or $j3.orders.Count -ne 30) {
                throw "Expected 30 meds & 30 orders, got $($j3.medicines.Count) / $($j3.orders.Count)"
            }
        }

        Run-BackendTest "BK-03A" "Bao mat Static Server: Chan Path Traversal qua raw TCP socket (../outside_secret.txt)" {
            $rawReq = "GET /../outside_secret.txt HTTP/1.1`r`nHost: 127.0.0.1:$sandboxPort`r`nConnection: close`r`n`r`n"
            $resp = Send-RawSocketHttpRequest -Port $sandboxPort -RawRequestText $rawReq
            if ($resp.StatusCode -eq 200 -or $resp.RawResponse.Contains("SENSITIVE_OUTSIDE_WEBROOT")) {
                throw "LO HONG NGHIEM TRONG: Raw socket Path Traversal /../outside_secret.txt doc duoc file ngoai webroot (HTTP $($resp.StatusCode))!"
            }
        }

        Run-BackendTest "BK-03B" "Bao mat Static Server: Chan truy cap truc tiep /data/*.json qua HTTP" {
            $rData = Invoke-HttpRaw "$baseUrl/data/orders_2026.json"
            if ($rData.StatusCode -eq 200 -and $rData.Content.Contains("HD261125-1")) {
                throw "LO HONG BAO MAT: Cho phep tai truc tiep JSON /data/orders_2026.json qua static HTTP (200 OK)!"
            }
        }

        Run-BackendTest "BK-04" "CORS Preflight: OPTIONS /api/database cho phep X-Base-Version, X-Force-Shrink va X-Force-Version" {
            $rOpt = Invoke-HttpRaw -Url "$baseUrl/api/database" -Method "OPTIONS" -Headers @{
                "Origin" = "http://medica.com"
                "Access-Control-Request-Method" = "POST"
                "Access-Control-Request-Headers" = "Content-Type, X-Base-Version, X-Force-Shrink, X-Force-Version"
            }
            $allow = ([string]$rOpt.Headers["Access-Control-Allow-Headers"]).ToLower()
            $missing = @()
            foreach ($hdr in @("x-base-version", "x-force-shrink", "x-force-version")) {
                if (!$allow.Contains($hdr)) { $missing += $hdr }
            }
            if ($missing.Count -gt 0) {
                throw "Access-Control-Allow-Headers thieu: $($missing -join ', ') (hien tai: '$allow')"
            }
        }

        Run-BackendTest "BK-05" "Optimistic Lock & Shrink Guard: Chan version cu (409), chan xoa >20% & chan gia mao X-Force-Shrink trong body JSON" {
            $curDb = (Invoke-HttpRaw "$baseUrl/api/database").Content | ConvertFrom-Json
            $curVer = [long]$curDb.version

            $staleDb = @{
                baseVersion = ($curVer - 1)
                settings = $curDb.settings
                medicines = $curDb.medicines
                suppliers = $curDb.suppliers
                customers = $curDb.customers
                orders = $curDb.orders
                stockInOrders = $curDb.stockInOrders
                vouchers = $curDb.vouchers
                purchaseReturns = $curDb.purchaseReturns
                settingsHistory = @()
                auditLog = @()
            }
            $rStale = Invoke-HttpRaw -Url "$baseUrl/api/database" -Method "POST" -Body ($staleDb | ConvertTo-Json -Depth 6 -Compress)
            if ($rStale.StatusCode -ne 409) { throw "Stale baseVersion phai tra ve 409, nhung tra ve $($rStale.StatusCode)" }
            $afterStale = (Invoke-HttpRaw "$baseUrl/api/database").Content | ConvertFrom-Json
            if ([long]$afterStale.version -ne $curVer -or $afterStale.orders.Count -ne $curDb.orders.Count) {
                throw "Request bi tu choi 409 (stale version) da lam thay doi version/orders ($($afterStale.version) vs $curVer)"
            }

            $shrinkDb = @{
                baseVersion = $curVer
                settings = $curDb.settings
                medicines = @($curDb.medicines[0..1])
                suppliers = $curDb.suppliers
                customers = $curDb.customers
                orders = $curDb.orders
                stockInOrders = $curDb.stockInOrders
                vouchers = $curDb.vouchers
                purchaseReturns = @(@{ id = "X-Force-Shrink: true"; note = "X-Force-Version: true" })
                settingsHistory = @()
                auditLog = @()
            }
            $rShrink = Invoke-HttpRaw -Url "$baseUrl/api/database" -Method "POST" -Body ($shrinkDb | ConvertTo-Json -Depth 6 -Compress)
            if ($rShrink.StatusCode -ne 409) {
                throw "Shrink guard khong chan duoc xoa 30->2 thuoc (status=$($rShrink.StatusCode))"
            }
            $afterShrink = (Invoke-HttpRaw "$baseUrl/api/database").Content | ConvertFrom-Json
            if ([long]$afterShrink.version -ne $curVer -or $afterShrink.medicines.Count -ne 30 -or $afterShrink.purchaseReturns.Count -ne $curDb.purchaseReturns.Count) {
                throw "Request bi tu choi 409 (shrink guard) da lam thay doi du lieu/version ($($afterShrink.medicines.Count) meds, v=$($afterShrink.version))!"
            }
        }

        Run-BackendTest "BK-06" "Phan vung theo nam: Xoa toan bo don nam cu (2025) phai xoa sach orders_2025.json (khong hoi sinh)" {
            $curDb = (Invoke-HttpRaw "$baseUrl/api/database").Content | ConvertFrom-Json
            $only2026 = @($curDb.orders | Where-Object { $_.createdAt.StartsWith("2026") })
            $nextDb = @{
                baseVersion = [long]$curDb.version
                settings = $curDb.settings
                medicines = $curDb.medicines
                suppliers = $curDb.suppliers
                customers = $curDb.customers
                orders = $only2026
                stockInOrders = $curDb.stockInOrders
                vouchers = $curDb.vouchers
                purchaseReturns = $curDb.purchaseReturns
                settingsHistory = @()
                auditLog = @()
            }
            $rSave = Invoke-HttpRaw -Url "$baseUrl/api/database" -Method "POST" -Body ($nextDb | ConvertTo-Json -Depth 6 -Compress)
            if ($rSave.StatusCode -ne 200) { throw "Save after removing 2025 orders failed with $($rSave.StatusCode): $($rSave.Content)" }

            Stop-SandboxServer -Proc $sandboxProc
            $sandboxProc = Start-SandboxServer -ExePath $sandboxExe -WorkDir $sandboxWebRoot -Port $sandboxPort -ExpectedMarker $sandboxId
            $afterRestart = (Invoke-HttpRaw "$baseUrl/api/database").Content | ConvertFrom-Json
            $resurrected2025 = @($afterRestart.orders | Where-Object { $_.createdAt.StartsWith("2025") })
            if ($resurrected2025.Count -gt 0) {
                throw "BUG NGHIEM TRONG: $($resurrected2025.Count) don nam 2025 da bi xoa tu dong hoi sinh lai sau khi restart do file orders_2025.json khong duoc don!"
            }
        }

        Run-BackendTest "BK-07" "Crash Recovery: .tx_journal hong phai khoi phuc dung 30 thuoc SP1..SP30 tu .txbak vao medicines.json" {
            Stop-SandboxServer -Proc $sandboxProc
            $medLive = Join-Path $sandboxWebData "medicines.json"
            $medBak = Join-Path $sandboxWebData "medicines.json.txbak"
            $journal = Join-Path $sandboxWebData ".tx_journal"

            Copy-Item $medLive $medBak -Force
            Start-Sleep -Milliseconds 100
            [System.IO.File]::WriteAllText($medLive, "{CORRUPT_TRUNCATED", $utf8NoBom)
            [System.IO.File]::WriteAllText($journal, "{INVALID_JOURNAL", $utf8NoBom)

            $sandboxProc = Start-SandboxServer -ExePath $sandboxExe -WorkDir $sandboxWebRoot -Port $sandboxPort -ExpectedMarker $sandboxId
            $liveText = [System.IO.File]::ReadAllText($medLive, [System.Text.Encoding]::UTF8)
            $restoredValid = $false
            $restoreReason = ""
            try {
                $parsedMed = $liveText | ConvertFrom-Json
                if ($parsedMed -is [array] -and $parsedMed.Count -eq 1 -and $parsedMed[0] -is [array]) { $parsedMed = $parsedMed[0] }
                $hasAllIds = $parsedMed.Count -eq 30 -and ($parsedMed[0].id -eq "SP1") -and ($parsedMed[29].id -eq "SP30") -and ($parsedMed[0].stockUnits -eq 100)
                if ($hasAllIds) { $restoredValid = $true }
                else { $restoreReason = "Noi dung khong khop backup (count=$($parsedMed.Count))" }
            } catch {
                $restoreReason = "medicines.json van bi corrupt khong parse duoc JSON"
            }

            if (!$restoredValid) {
                if (!(Test-Path $medBak)) {
                    throw "LOI PHUC HOI NGHIEM TRONG: .tx_journal hong, $restoreReason va he thong da XOA MAT .txbak!"
                }
                throw "LOI PHUC HOI: Sau khi khoi dong lai, $restoreReason!"
            }
        }

        Run-BackendTest "BK-08" "Concurrency Stress: 5 ket noi GET /api/database dong thoi khong deadlock/500" {
            [System.IO.File]::WriteAllText((Join-Path $sandboxWebData "medicines.json"), ($meds | ConvertTo-Json -Compress), $utf8NoBom)
            Stop-SandboxServer -Proc $sandboxProc
            $sandboxProc = Start-SandboxServer -ExePath $sandboxExe -WorkDir $sandboxWebRoot -Port $sandboxPort -ExpectedMarker $sandboxId

            $jobs = 1..5 | ForEach-Object {
                Start-Job -ScriptBlock {
                    param($u)
                    [System.Net.WebRequest]::DefaultWebProxy = $null
                    $r = Invoke-WebRequest -Uri "$u/api/database" -Method Get -UseBasicParsing -TimeoutSec 15
                    return $r.StatusCode
                } -ArgumentList $baseUrl
            }
            $codes = $jobs | Wait-Job -Timeout 20 | Receive-Job
            $jobs | Remove-Job -Force
            if ($codes.Count -ne 5) { throw "Chi hoan tat $($codes.Count)/5 request dong thoi" }
            foreach ($c in $codes) {
                if ($c -ne 200) { throw "Concurrent request tra ve ma $c" }
            }
        }

        Run-BackendTest "BK-09" "Incremental Fast Save: POST /api/orders ghi nhanh, idempotent clientTxId va chan 409 version_conflict" {
            $cur = (Invoke-HttpRaw "$baseUrl/api/database").Content | ConvertFrom-Json
            $initVer = [long]$cur.version
            $txId = "tx_fast_bk09_" + [Guid]::NewGuid().ToString("N").Substring(0, 8)
            $curYear = (Get-Date).ToString("yyyy")
            $createdAt = "$curYear-11-28T10:15:00+07:00"

            $incPayload = @{
                baseVersion = $initVer
                order = @{
                    id = "HD_FAST_BK09"
                    clientTxId = $txId
                    createdAt = $createdAt
                    paymentMethod = "cash"
                    customerName = "Khach Fast BK09"
                    customerPhone = "0988777666"
                    totalAmount = 200000
                    items = @(@{ medicineId = "SP1"; medicineName = "Thuoc 1"; unit = "Hộp"; quantity = 2; price = 100000 })
                }
                voucher = @{
                    id = "PT_FAST_BK09"
                    type = "receipt"
                    paymentMethod = "cash"
                    category = "Thu tiền bán thuốc"
                    amount = 200000
                    refId = "HD_FAST_BK09"
                    createdAt = $createdAt
                }
                customer = @{
                    id = "KH_BK09"
                    name = "Khach Fast BK09"
                    phone = "0988777666"
                    points = 2
                    totalSpent = 200000
                    ordersCount = 1
                }
                stockDeltas = @(@{ medicineId = "SP1"; deltaUnits = -20 })
                auditLogs = @(@{ id = "AUDIT_BK09_1"; staff = "ADMIN"; feature = "Hóa đơn"; details = "Fast BK09"; timestamp = $createdAt; actionType = "create" })
            }

            $rInc = Invoke-HttpRaw -Url "$baseUrl/api/orders" -Method "POST" -Body ($incPayload | ConvertTo-Json -Depth 6 -Compress) -Headers @{ "X-Base-Version" = "$initVer" }
            if ($rInc.StatusCode -ne 200) { throw "POST /api/orders failed ($($rInc.StatusCode)): $($rInc.Content)" }
            $incObj = $rInc.Content | ConvertFrom-Json
            if (-not $incObj.fastPath) { throw "Response thieu fastPath=true" }
            if ([long]$incObj.version -le $initVer) { throw "Version khong tang sau POST /api/orders ($($incObj.version) <= $initVer)" }

            # Idempotent retry với cùng clientTxId (kể cả dùng lại baseVersion cũ do rớt mạng)
            $rDup = Invoke-HttpRaw -Url "$baseUrl/api/orders" -Method "POST" -Body ($incPayload | ConvertTo-Json -Depth 6 -Compress) -Headers @{ "X-Base-Version" = "$initVer" }
            if ($rDup.StatusCode -ne 200) { throw "Retry cung clientTxId phai tra 200 idempotent, thuc te: $($rDup.StatusCode)" }
            $dupObj = $rDup.Content | ConvertFrom-Json
            if (-not $dupObj.deduplicated) { throw "Retry cung clientTxId phai tra deduplicated=true" }

            # Gửi đơn KHÁC nhưng version CŨ -> phải bị chặn 409
            $incPayload.order.id = "HD_STALE_BK09"
            $incPayload.order.clientTxId = "tx_stale_" + [Guid]::NewGuid().ToString("N").Substring(0, 8)
            $rStale = Invoke-HttpRaw -Url "$baseUrl/api/orders" -Method "POST" -Body ($incPayload | ConvertTo-Json -Depth 6 -Compress) -Headers @{ "X-Base-Version" = "$initVer" }
            if ($rStale.StatusCode -ne 409) { throw "Ky vong 409 cho baseVersion cu nhung nhan $($rStale.StatusCode)" }

            # Kiểm tra dữ liệu thực tế trên server sau fast save (không bị trừ kho 2 lần, không trùng đơn)
            $after = (Invoke-HttpRaw "$baseUrl/api/database").Content | ConvertFrom-Json
            $matchedOrders = @($after.orders | Where-Object { $_.id -eq "HD_FAST_BK09" })
            if ($matchedOrders.Count -ne 1) { throw "Ky vong dung 1 don HD_FAST_BK09, thuc te: $($matchedOrders.Count)" }
            $sp1 = $after.medicines | Where-Object { $_.id -eq "SP1" } | Select-Object -First 1
            if ([double]$sp1.stockUnits -ne 80) { throw "Ton kho SP1 sau khi tru -20 phai la 80 (khong tru 2 lan), thuc te: $($sp1.stockUnits)" }
            $matchedVouchers = @($after.vouchers | Where-Object { $_.id -eq "PT_FAST_BK09" })
            if ($matchedVouchers.Count -ne 1) { throw "Ky vong dung 1 phieu thu PT_FAST_BK09, thuc te: $($matchedVouchers.Count)" }
            $matchedAudit = @($after.auditLog | Where-Object { $_.id -eq "AUDIT_BK09_1" })
            if ($matchedAudit.Count -ne 1) { throw "Ky vong co 1 audit log AUDIT_BK09_1, thuc te: $($matchedAudit.Count)" }
        }
    }

    if ($IncludeDataAudit -and -not $SkipDataAudit) {
        Write-Host "`n=== Stage 4B: Opt-In Snapshot Data Integrity Audit (via FileShare.ReadWrite Copy) ===" -ForegroundColor Cyan
        Run-BackendTest "DATA-01" "Parse JSON tat ca partition nam & kiem tra kieu so stockUnits trong ban snapshot copy" {
            $sourceDataDir = if (![string]::IsNullOrEmpty($DataAuditDir)) { $DataAuditDir } else { Join-Path $root "data" }
            if (!(Test-Path $sourceDataDir)) { throw "Khong tim thay thu muc du lieu audit: $sourceDataDir" }
            $snapshotDir = Join-Path $sandboxDir "audit_snapshot"
            New-Item -ItemType Directory -Path $snapshotDir -Force | Out-Null

            $coreFiles = @("settings.json", "medicines.json", "suppliers.json", "customers.json")
            foreach ($fn in $coreFiles) {
                $fp = Join-Path $sourceDataDir $fn
                if (!(Test-Path $fp)) { throw "Thieu file du lieu bat buoc: $fn" }
            }

            $partitionFiles = @(Get-ChildItem -Path $sourceDataDir -File -Filter "*.json" |
                Where-Object { $_.Name -match "^(orders|stockin|vouchers|returns)_\d{4}\.json$" } |
                Sort-Object Name |
                ForEach-Object { $_.Name })
            if ($partitionFiles.Count -eq 0) {
                throw "Khong tim thay file partition nam nao (orders_YYYY.json / stockin_YYYY.json / ...) trong $sourceDataDir"
            }

            $auditFiles = @($coreFiles + $partitionFiles)
            # Copy per-file with FileShare.ReadWrite (for strict cross-file point-in-time snapshot, pass a backup folder via -DataAuditDir)
            foreach ($fn in $auditFiles) {
                $srcPath = Join-Path $sourceDataDir $fn
                $dstPath = Join-Path $snapshotDir $fn
                $inFs = New-Object System.IO.FileStream($srcPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
                try {
                    $outFs = New-Object System.IO.FileStream($dstPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
                    try {
                        $inFs.CopyTo($outFs)
                    } finally {
                        $outFs.Close()
                    }
                } finally {
                    $inFs.Close()
                }
            }

            foreach ($fn in $auditFiles) {
                $snapPath = Join-Path $snapshotDir $fn
                $raw = [System.IO.File]::ReadAllText($snapPath, [System.Text.Encoding]::UTF8)
                $parsed = $raw | ConvertFrom-Json
                if ($null -eq $parsed) { throw "File snapshot $fn khong hop le (null JSON)" }
                if ($fn -eq "medicines.json") {
                    $badStock = @($parsed | Where-Object { $null -eq $_.stockUnits -or ($_.stockUnits -isnot [int] -and $_.stockUnits -isnot [long] -and $_.stockUnits -isnot [double] -and $_.stockUnits -isnot [decimal]) })
                    if ($badStock.Count -gt 0) {
                        throw "Co $($badStock.Count) thuoc trong medicines.json co stockUnits null/khong hop le (vi du: $($badStock[0].id))"
                    }
                }
            }
        }
    } else {
        Write-Host "`n[INFO] Stage 4B (DATA-01) dang tat mac dinh (opt-in: truyen -IncludeDataAudit de audit ban copy data/*.json)." -ForegroundColor DarkGray
    }

} finally {
    Stop-SandboxServer -Proc $sandboxProc
    if (Test-Path $sandboxDir) {
        Remove-Item -Path $sandboxDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Write-Host "`n----------------------------------------------------------------------" -ForegroundColor Cyan
Write-Host "   BACKEND SANDBOX SUMMARY: $totalPassed PASSED | $totalFailed FAILED" -ForegroundColor $(if ($totalFailed -eq 0) { "Green" } else { "Red" })
Write-Host "----------------------------------------------------------------------`n" -ForegroundColor Cyan

@{
    timestamp   = (Get-Date).ToString("o")
    total       = ($totalPassed + $totalFailed)
    passed      = $totalPassed
    failed      = $totalFailed
    results     = $results
} | ConvertTo-Json -Depth 4 | Set-Content -Path $OutJsonPath -Encoding UTF8

if ($totalFailed -gt 0) { exit 1 } else { exit 0 }
