$ErrorActionPreference = 'Stop'
$runtime = Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe'
if ($env:GLASSLINE_PYTHON) {
    $interpreter = $env:GLASSLINE_PYTHON
    $pythonArguments = @()
} elseif (Test-Path -LiteralPath $runtime) {
    $interpreter = $runtime
    $pythonArguments = @()
} elseif (Get-Command py.exe -ErrorAction SilentlyContinue) {
    $interpreter = 'py.exe'
    $pythonArguments = @('-3.12')
} else {
    $interpreter = 'python'
    $pythonArguments = @()
}

$packages = Join-Path $PSScriptRoot 'native-packages'
$requirements = Join-Path $PSScriptRoot 'requirements-native.txt'
& $interpreter @pythonArguments -m pip --disable-pip-version-check install --only-binary=:all: --upgrade --target $packages --requirement $requirements
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& $interpreter @pythonArguments (Join-Path $PSScriptRoot 'decode_native.py') --probe
exit $LASTEXITCODE
