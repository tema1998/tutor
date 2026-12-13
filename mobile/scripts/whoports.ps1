8000..8010 | ForEach-Object {
  Get-NetTCPConnection -LocalPort $_ -State Listen -ErrorAction SilentlyContinue
} | Select-Object LocalPort, OwningProcess | Sort-Object -Unique OwningProcess
