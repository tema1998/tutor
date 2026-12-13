Get-NetTCPConnection -LocalPort 8000 -State Listen | Select-Object -Expand OwningProcess | ForEach-Object {
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$_"
  "$($p.ProcessId) $($p.Name) :: $($p.CommandLine)"
}
