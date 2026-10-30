<#
.SYNOPSIS
  Read the TradeDesk desk snapshot (GET /api/desk/snapshot) from the local hub: discovery, or one explicit market.
.DESCRIPTION
  A convenience over the one plain command the contract needs (docs/SNAPSHOT_API.md):
      Invoke-RestMethod http://127.0.0.1:8740/api/desk/snapshot
  It builds the URL safely from a bounded market id, uses a short timeout, keeps the HTTP status and the hub's error
  body on a failure, and prints only the whitelisted response as JSON. No credentials, tokens, provider commands,
  disk capture or execution-policy changes; it reads, it never controls.
.PARAMETER Market
  Source-qualified market id from discovery, e.g. 'rithmic|CME:MNQZ6'. Omitted: discovery (the live markets present).
.PARAMETER Port
  Hub port (default 8740, the desk's).
.PARAMETER TimeoutSec
  Request timeout (default 5 s).
.EXAMPLE
  .\scripts\snapshot.ps1
  .\scripts\snapshot.ps1 -Market 'rithmic|CME:MNQZ6'
#>
[CmdletBinding()]
param(
  [ValidatePattern('^[a-z][a-z0-9-]{1,31}\|[A-Z0-9]{2,10}:[A-Za-z0-9 ._/-]{1,40}$')][ValidateLength(1, 64)][string]$Market,
  [ValidateRange(1024, 65535)][int]$Port = 8740,
  [ValidateRange(1, 30)][int]$TimeoutSec = 5
)
$ErrorActionPreference = 'Stop'
$url = "http://127.0.0.1:$Port/api/desk/snapshot"
if ($Market) { $url += '?market=' + [uri]::EscapeDataString($Market) }
try {
  $response = Invoke-WebRequest -Uri $url -Method Get -TimeoutSec $TimeoutSec -UseBasicParsing
  $response.Content
} catch {
  $r = $_.Exception.Response
  if ($r -and $r.StatusCode) {
    $status = [int]$r.StatusCode
    $body = ''
    try { $stream = $r.GetResponseStream(); if ($stream) { $reader = New-Object System.IO.StreamReader($stream); $body = $reader.ReadToEnd() } } catch { }
    if (-not $body -and $_.ErrorDetails) { $body = $_.ErrorDetails.Message }
    Write-Error -Message ("HTTP $status from $url" + $(if ($body) { ": $body" } else { '' })) -ErrorAction Continue
    exit 1
  }
  Write-Error -Message ("No response from $url (" + $_.Exception.Message + ')') -ErrorAction Continue
  exit 2
}
