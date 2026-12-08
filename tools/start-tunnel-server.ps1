# Bật game server trên máy này + Cloudflare Quick Tunnel, in ra link mời bạn bè.
# Chạy bằng tools\start-tunnel-server.bat (bấm đúp). Nhấn Enter trong cửa sổ này để tắt cả hai.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
# Server chạy từ bản ĐÃ ĐƯA LÊN (origin/master) trong thư mục riêng, không dính code đang sửa dở.
$live = Join-Path (Split-Path -Parent $root) 'HKGHpvp-live'
$port = 8788
$cloudflared = 'C:\Program Files (x86)\cloudflared\cloudflared.exe'
$pagesUrl = 'https://toantran3056.github.io/nhiet-huyet-loi-dai/'

function Test-PortOpen { [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) }
function Stop-PortOwner {
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
}

if (-not (Test-Path $cloudflared)) { Write-Host "Không thấy cloudflared tại $cloudflared" -ForegroundColor Red; Read-Host 'Enter để thoát'; exit 1 }

if (Test-PortOpen) {
  $ans = Read-Host "Cổng $port đang có server khác chạy. Tắt nó và bật mới? (y/n)"
  if ($ans -ne 'y') { exit 0 }
  Stop-PortOwner; Start-Sleep -Seconds 1
}

Write-Host 'Đang lấy bản mới nhất đã đưa lên...' -ForegroundColor Cyan
git -C $root fetch -q origin
if (-not (Test-Path $live)) {
  git -C $root worktree add -q --detach $live origin/master
} else {
  git -C $live checkout -q --detach origin/master
}
if (-not (Test-Path (Join-Path $live 'node_modules'))) {
  New-Item -ItemType Junction -Path (Join-Path $live 'node_modules') -Target (Join-Path $root 'node_modules') | Out-Null
}
Write-Host ("Bản server: " + (git -C $live log -1 --format='%h %s')) -ForegroundColor DarkGray

Write-Host 'Đang bật game server (cửa sổ riêng)...' -ForegroundColor Cyan
$server = Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$live'; `$env:PORT='$port'; npm run server" -PassThru

$deadline = (Get-Date).AddSeconds(120)
while (-not (Test-PortOpen)) {
  if ((Get-Date) -gt $deadline) { Write-Host 'Server không lên sau 120s, xem cửa sổ server.' -ForegroundColor Red; Read-Host 'Enter để thoát'; exit 1 }
  Start-Sleep -Milliseconds 500
}
Write-Host "Server đã sẵn sàng ở cổng $port." -ForegroundColor Green

Write-Host 'Đang mở tunnel Cloudflare...' -ForegroundColor Cyan
$log = Join-Path $env:TEMP 'hkgh-cloudflared.log'
Remove-Item $log -ErrorAction SilentlyContinue
$tunnel = Start-Process $cloudflared -ArgumentList 'tunnel', '--no-autoupdate', '--url', "http://localhost:$port" `
  -RedirectStandardError $log -WindowStyle Hidden -PassThru

$url = $null
$deadline = (Get-Date).AddSeconds(60)
while (-not $url) {
  if ((Get-Date) -gt $deadline) { Write-Host "Không lấy được link tunnel. Xem log: $log" -ForegroundColor Red; break }
  Start-Sleep -Milliseconds 500
  if (Test-Path $log) {
    $m = Select-String -Path $log -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($m) { $url = $m.Matches[0].Value }
  }
}

if ($url) {
  $link = $pagesUrl + '?server=' + ($url -replace '^https://', 'wss://')
  Set-Clipboard -Value $link
  Write-Host ''
  Write-Host 'LINK MỜI BẠN BÈ (đã copy sẵn, chỉ cần Ctrl+V):' -ForegroundColor Yellow
  Write-Host $link -ForegroundColor White
  Write-Host ''
  Write-Host 'Vừa bật xong mà vào chưa được thì đợi thêm ~15 giây rồi thử lại.'
  # Mở link trong Notepad để dễ bôi đen / copy (cửa sổ cmd khó chọn chữ).
  $linkFile = Join-Path $env:TEMP 'hkgh-link-moi-ban.txt'
  Set-Content -Path $linkFile -Value $link -Encoding UTF8
  Start-Process notepad.exe $linkFile
}

Write-Host ''
Read-Host 'Nhấn Enter để TẮT server và tunnel'
Stop-Process -Id $tunnel.Id -Force -ErrorAction SilentlyContinue
Stop-PortOwner
Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue
Write-Host 'Đã tắt.' -ForegroundColor Green
Start-Sleep -Seconds 2
