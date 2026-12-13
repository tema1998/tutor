Get-CimInstance Win32_Process -Filter "Name='python.exe' OR Name='uvicorn.exe'" |
  Where-Object { $_.CommandLine -match 'uvicorn|app\.main|fastapi' } |
  ForEach-Object { "$($_.ProcessId) :: $($_.CommandLine)" }
