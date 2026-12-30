$state = Join-Path $PSScriptRoot '.dev'
foreach ($name in @('api', 'ui')) {
  $pidFile = Join-Path $state "$name.pid"
  if (Test-Path $pidFile) {
    $processId = [int](Get-Content $pidFile)
    $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
    # Tras reiniciar el PC, ese numero puede ser de otro programa: el nuestro es node y arranco antes de apuntar el numero.
    $ours = $process -and $process.ProcessName -eq 'node' -and $process.StartTime -le (Get-Item -LiteralPath $pidFile).LastWriteTime.AddSeconds(5)
    if ($ours) { Stop-Process -Id $processId -Force; Write-Output "$name detenido" }
    Remove-Item -LiteralPath $pidFile
  }
}
