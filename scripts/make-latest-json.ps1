param(
  [string]$Notes = ""
)

$ErrorActionPreference = "Stop"
$conf = Get-Content -Raw -Path "$PSScriptRoot\..\src-tauri\tauri.conf.json" | ConvertFrom-Json
$version = $conf.version
$nsisDir = Join-Path $PSScriptRoot "..\src-tauri\target\release\bundle\nsis"
$exeName = "Bullet Point_${version}_x64-setup.exe"
$exePath = Join-Path $nsisDir $exeName
$sigPath = "$exePath.sig"

if (!(Test-Path $exePath)) { throw "Instalador não encontrado: $exePath" }
if (!(Test-Path $sigPath)) { throw "Assinatura não encontrada: $sigPath (rode o build com TAURI_SIGNING_PRIVATE_KEY definido)" }

$signature = (Get-Content -Raw -Path $sigPath).Trim()
# O GitHub Releases substitui espaços por pontos no nome do arquivo anexado
$githubAssetName = $exeName -replace ' ', '.'
$url = "https://github.com/Darlyson/Bullet_Point/releases/download/v$version/$githubAssetName"

$latest = [ordered]@{
  version   = $version
  notes     = if ($Notes) { $Notes } else { "Bullet Point v$version" }
  pub_date  = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  platforms = [ordered]@{
    "windows-x86_64" = [ordered]@{
      signature = $signature
      url       = $url
    }
  }
}

$outPath = Join-Path $nsisDir "latest.json"
$json = $latest | ConvertTo-Json -Depth 5
# UTF-8 sem BOM (PowerShell 5.1 adiciona BOM no Set-Content -Encoding UTF8, quebrando o serde_json do Tauri)
[System.IO.File]::WriteAllText($outPath, $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "Gerado: $outPath"
Write-Host "Suba na GitHub Release v${version}:"
Write-Host "  1) $exePath"
Write-Host "  2) $outPath"
