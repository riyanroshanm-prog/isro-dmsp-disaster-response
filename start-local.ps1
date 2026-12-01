param(
  [int]$Port = 4173
)

$ErrorActionPreference = "Stop"
Write-Host "Starting ISRO DMSP Agentic Disaster Response System on http://127.0.0.1:$Port" -ForegroundColor Cyan
python "$PSScriptRoot\serve.py" $Port
