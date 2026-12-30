# Comprueba que la API y la web responden y prueba la web por dentro (check-web.js). Si estan paradas, las arranca y las vuelve a parar.
# Termina con codigo 0 si todo va bien y 1 si algo falla.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$targets = @(@{Name='API'; Url='http://127.0.0.1:3000/'}, @{Name='UI'; Url='http://127.0.0.1:8080/'})
function Test-Target($target) {
  try { return (Invoke-WebRequest -Uri $target.Url -TimeoutSec 3 -UseBasicParsing).StatusCode -eq 200 } catch { return $false }
}
$ok = $true
$started = $false
try {
  # Si solo falta una, no se reinicia nada: lo que ya este abierto sigue abierto y se dice cual falta.
  if (@($targets | Where-Object { Test-Target $_ }).Count -eq 0) {
    $started = $true
    & (Join-Path $PSScriptRoot 'run-dev.ps1') -SinNavegador | Out-Null
  }
  foreach ($target in $targets) {
    if (Test-Target $target) { Write-Output "$($target.Name) OK - $($target.Url)" }
    else { Write-Output "$($target.Name) NO DISPONIBLE - $($target.Url)"; $ok = $false }
  }
  if ($ok) {
    if (Test-Path (Join-Path $PSScriptRoot 'lector-favoritos/node_modules/playwright-core')) {
      & node (Join-Path $PSScriptRoot 'check-web.js')
      $ok = $LASTEXITCODE -eq 0
    } else {
      Write-Output 'WEB SIN PROBAR - ejecuta npm install en tools/lector-favoritos'
      $ok = $false
    }
  }
} catch {
  Write-Output "FALLO $($_.Exception.Message)"
  $ok = $false
} finally {
  if ($started) { & (Join-Path $PSScriptRoot 'stop-dev.ps1') | Out-Null }
}
if ($ok) { Write-Output 'TODO BIEN' } else { Write-Output 'HAY FALLOS' }
exit [int](-not $ok)
