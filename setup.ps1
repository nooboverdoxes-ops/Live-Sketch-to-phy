# One-Click Setup Script for Space Sketch Studio (Node.js + Meta AnimatedDrawings)
# Run on any new Windows laptop after `git clone`:  .\setup.ps1

Write-Host "=== 1/4 Installing Node.js dependencies ===" -ForegroundColor Cyan
npm install
if ($LASTEXITCODE -ne 0) { Write-Error "npm install failed"; exit 1 }

Write-Host "=== 2/4 Checking Meta AnimatedDrawings repo ===" -ForegroundColor Cyan
if (-not (Test-Path ".\AnimatedDrawings")) {
  git clone https://github.com/facebookresearch/AnimatedDrawings.git
  if ($LASTEXITCODE -ne 0) { Write-Error "git clone AnimatedDrawings failed"; exit 1 }
} else {
  Write-Host "AnimatedDrawings folder already exists, skipping clone."
}

Write-Host "=== 3/4 Setting up Conda Python 3.8 environment ===" -ForegroundColor Cyan
$condaCmd = Get-Command conda -ErrorAction SilentlyContinue
if (-not $condaCmd) {
  Write-Host "ERROR: Conda (Miniconda) is not installed on this machine!" -ForegroundColor Red
  Write-Host "Please install Miniconda (Windows 64-bit x86_64) and check 'Add to PATH', then re-run .\setup.ps1" -ForegroundColor Yellow
  exit 1
}

$pyCandidates = @(
  "$env:USERPROFILE\miniconda3\envs\animated_drawings\python.exe",
  "$env:USERPROFILE\anaconda3\envs\animated_drawings\python.exe",
  "C:\ProgramData\miniconda3\envs\animated_drawings\python.exe",
  "C:\ProgramData\anaconda3\envs\animated_drawings\python.exe"
)
$pyExe = $pyCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $pyExe) {
  conda create -n animated_drawings python=3.8.19 -c conda-forge --override-channels -y
  $pyExe = $pyCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}

if (-not $pyExe) {
  Write-Error "Could not locate animated_drawings python.exe after conda create."
  exit 1
}

Write-Host "=== 4/4 Installing AnimatedDrawings into Python 3.8 ($pyExe) ===" -ForegroundColor Cyan
& $pyExe -m pip install -e ".\AnimatedDrawings"
if ($LASTEXITCODE -ne 0) { Write-Error "pip install AnimatedDrawings failed"; exit 1 }

Write-Host ""
Write-Host "ALL DONE! Run 'npm run dev' to start Space Sketch Studio." -ForegroundColor Green
