$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$env:LISTEN = '127.0.0.1:8080'
$env:PUBLIC_URL = 'http://localhost:8080'
$env:SSH_LISTEN = '127.0.0.1:2222'
$env:DATA_DIR = './data'
cargo run --locked
exit $LASTEXITCODE
