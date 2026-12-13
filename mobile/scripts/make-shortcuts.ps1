$ws = New-Object -ComObject WScript.Shell
$desktop = [IO.Path]::Combine($env:USERPROFILE, 'Desktop')

$s = $ws.CreateShortcut([IO.Path]::Combine($desktop, 'Skillio Emulator.lnk'))
$s.TargetPath = 'C:\Projects\tutor\mobile\scripts\run-emulator.bat'
$s.WorkingDirectory = 'C:\Projects\tutor\mobile'
$s.IconLocation = "$env:LOCALAPPDATA\Android\Sdk\emulator\emulator.exe,0"
$s.Save()

$s2 = $ws.CreateShortcut([IO.Path]::Combine($desktop, 'Skillio APK.lnk'))
$s2.TargetPath = 'C:\Projects\tutor\mobile\scripts\build-apk.bat'
$s2.WorkingDirectory = 'C:\Projects\tutor\mobile'
$s2.IconLocation = 'shell32.dll,165'
$s2.Save()

'created'
