Get-CimInstance Win32_Process -Filter "Name='python.exe' OR Name='uvicorn.exe' OR Name='pythonw.exe'" |
  ForEach-Object { "$($_.ProcessId) ppid=$($_.ParentProcessId) :: $($_.CommandLine)" }
