<#
.SYNOPSIS
  Keeps trying to create a free Oracle Cloud Ampere A1 VM ("Out of capacity" retry loop) and stops as soon as
  one is created. Runs on Windows PowerShell 5.1+ with the OCI CLI configured (see DEPLOY.md, "Getting an A1 machine").

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\oci-grab-a1.ps1
  powershell -ExecutionPolicy Bypass -File deploy\oci-grab-a1.ps1 -Sizes "2:12","1:6" -IntervalSeconds 90
#>
param(
  # OCPU:memoryGB sizes to try, biggest first. 4 OCPU / 24 GB is the whole Always Free allowance.
  [string[]]$Sizes = @("4:24", "2:12", "1:6"),
  [int]$IntervalSeconds = 60,          # pause between rounds (each round tries every availability domain)
  [string]$Name = "truthradar-a1",
  [string]$SshPublicKey = "$HOME\.ssh\truthradar.pub",
  [string]$CompartmentId = "",         # default: your tenancy (root compartment)
  [string]$SubnetId = "",              # default: the first public subnet found
  [int]$BootVolumeGB = 50,
  [string]$ConfigPath = "$HOME\.oci\config"
)

$ErrorActionPreference = "Stop"
$env:OCI_CLI_SUPPRESS_FILE_PERMISSIONS_WARNING = "True"
# -Sizes may arrive as one comma-separated string when run with -File
$Sizes = @(($Sizes -join ",") -split "," | ForEach-Object { $_.Trim() } | Where-Object { $_ })
foreach ($sz in $Sizes) { if ($sz -notmatch '^\d+:\d+$') { throw "Bad size '$sz'. Use OCPU:GB, e.g. -Sizes 4:24,2:12,1:6" } }
$shape = "VM.Standard.A1.Flex"

function Say($msg, $color = "Gray") { Write-Host ("[{0}] {1}" -f (Get-Date -Format "HH:mm:ss"), $msg) -ForegroundColor $color }

# Run the OCI CLI; returns @{ Ok; Text; Json }
function Invoke-Oci([string[]]$OciArgs) {
  # Oracle's errors arrive on stderr; don't let PowerShell turn them into fatal exceptions
  $ErrorActionPreference = "Continue"
  $text = (& oci @OciArgs 2>&1 | ForEach-Object { "$_" }) -join "`n"
  $ok = ($LASTEXITCODE -eq 0)
  $json = $null
  $start = $text.IndexOf("{")   # skip any warnings the CLI prints before its JSON
  if ($ok -and $start -ge 0) { $json = $text.Substring($start) | ConvertFrom-Json }
  return @{ Ok = $ok; Text = $text; Json = $json }
}

# ---------------------------------------------------------------- checks and discovery
if (-not (Get-Command oci -ErrorAction SilentlyContinue)) {
  throw "The OCI CLI isn't installed or isn't on PATH. See DEPLOY.md, 'Getting an A1 machine', step 2."
}
$cfgPath = $ConfigPath
if (-not (Test-Path $cfgPath)) { throw "No OCI CLI config found at $cfgPath. Run: oci setup config" }

if (-not $CompartmentId) {
  $line = Get-Content $cfgPath | Where-Object { $_ -match '^\s*tenancy\s*=' } | Select-Object -First 1
  if (-not $line) { throw "Couldn't read 'tenancy=' from $cfgPath." }
  $CompartmentId = ($line -split '=', 2)[1].Trim()
}

if (-not (Test-Path $SshPublicKey)) {
  $priv = $SshPublicKey -replace '\.pub$', ''
  Say "No SSH key at $SshPublicKey; creating one (private key: $priv)" Yellow
  New-Item -ItemType Directory -Force (Split-Path $priv) | Out-Null
  & ssh-keygen -t ed25519 -f $priv -N '""' -C truthradar -q
  if (-not (Test-Path $SshPublicKey)) { throw "ssh-keygen failed to create $SshPublicKey" }
}

Say "Checking your account..."
$r = Invoke-Oci @("iam", "availability-domain", "list", "--compartment-id", $CompartmentId)
if (-not $r.Ok) { throw "OCI CLI can't reach your account:`n$($r.Text)" }
$ads = @($r.Json.data | ForEach-Object { $_.name })
Say ("Availability domains: " + ($ads -join ", "))

$r = Invoke-Oci @("compute", "instance", "list", "--compartment-id", $CompartmentId, "--display-name", $Name)
if ($r.Ok -and $r.Json) {
  $live = @($r.Json.data | Where-Object { $_.'lifecycle-state' -notin @("TERMINATED", "TERMINATING") })
  if ($live.Count) { Say "An instance named '$Name' already exists ($($live[0].'lifecycle-state')). Nothing to do." Green; exit 0 }
}

if (-not $SubnetId) {
  $r = Invoke-Oci @("network", "subnet", "list", "--compartment-id", $CompartmentId, "--all")
  if (-not $r.Ok) { throw "Couldn't list subnets:`n$($r.Text)" }
  $pub = @($r.Json.data | Where-Object { -not $_.'prohibit-public-ip-on-vnic' -and $_.'lifecycle-state' -eq "AVAILABLE" })
  if (-not $pub.Count) { throw "No public subnet found. Create one with Networking > Virtual Cloud Networks > Start VCN Wizard > 'Create VCN with Internet Connectivity', then re-run." }
  $SubnetId = $pub[0].id
  Say "Using public subnet: $($pub[0].'display-name')"
}

$r = Invoke-Oci @("compute", "image", "list", "--compartment-id", $CompartmentId, "--operating-system", "Canonical Ubuntu",
  "--operating-system-version", "24.04", "--shape", $shape, "--sort-by", "TIMECREATED", "--sort-order", "DESC", "--limit", "20")
if (-not $r.Ok) { throw "Couldn't list images:`n$($r.Text)" }
$img = @($r.Json.data | Where-Object { $_.'display-name' -notmatch 'Minimal' }) | Select-Object -First 1
if (-not $img) { throw "No Ubuntu 24.04 image found for $shape." }
Say "Using image: $($img.'display-name')"

# ---------------------------------------------------------------- retry loop
$tmp = Join-Path $env:TEMP "oci-shape-config.json"
$round = 0
Say "Starting. Leave this window open; it stops by itself when a machine is created (Ctrl+C to quit)." Cyan
while ($true) {
  $round++
  foreach ($size in $Sizes) {
    $ocpus, $mem = $size -split ':'
    foreach ($ad in $ads) {
      ('{"ocpus": ' + $ocpus + ', "memoryInGBs": ' + $mem + '}') | Set-Content -Path $tmp -Encoding Ascii
      $r = Invoke-Oci @("compute", "instance", "launch",
        "--availability-domain", $ad, "--compartment-id", $CompartmentId,
        "--shape", $shape, "--shape-config", "file://$tmp",
        "--image-id", $img.id, "--subnet-id", $SubnetId, "--assign-public-ip", "true",
        "--display-name", $Name, "--ssh-authorized-keys-file", $SshPublicKey,
        "--boot-volume-size-in-gbs", "$BootVolumeGB")
      if ($r.Ok) {
        $id = $r.Json.data.id
        Say "GOT IT: $ocpus OCPU / $mem GB in $ad. Waiting for it to start..." Green
        1..3 | ForEach-Object { [console]::Beep(880, 300) }
        do {
          Start-Sleep 10
          $state = (Invoke-Oci @("compute", "instance", "get", "--instance-id", $id)).Json.data.'lifecycle-state'
          Say "State: $state"
        } while ($state -ne "RUNNING")
        $ip = ((Invoke-Oci @("compute", "instance", "list-vnics", "--instance-id", $id)).Json.data | Select-Object -First 1).'public-ip'
        $priv = $SshPublicKey -replace '\.pub$', ''
        Write-Host ""
        Say "Your A1 machine is running. Public IP: $ip" Green
        Say "Connect with:  ssh -i `"$priv`" ubuntu@$ip" Green
        Say "Next: point your DuckDNS domain at $ip, then follow DEPLOY.md step 6." Green
        Remove-Item $tmp -ErrorAction SilentlyContinue
        exit 0
      }
      if ($r.Text -match 'Out of (host )?capacity') {
        Say "Round ${round}: $ocpus OCPU / $mem GB in $ad - out of capacity"
      } elseif ($r.Text -match 'TooManyRequests|429') {
        Say "Oracle says we're asking too often; backing off 3 minutes." Yellow
        Start-Sleep 180
      } elseif ($r.Text -match 'LimitExceeded|QuotaExceeded') {
        Say "Limit exceeded for $ocpus OCPU / $mem GB (you may already use part of the free A1 allowance); trying smaller sizes." Yellow
      } else {
        Say "Unexpected error from Oracle; stopping so you can check it:" Red
        Write-Host $r.Text
        exit 1
      }
      Start-Sleep 3
    }
  }
  Start-Sleep $IntervalSeconds
}
