# Копія бази демо-стенду поза сервером: забирає найсвіжішу погодинну копію на цей ПК і перевіряє її.
# Разовий запуск:  powershell -NoProfile -ExecutionPolicy Bypass -File deploy\pull-backup.ps1
# Щодня — завдання планувальника «AcademyBooking pull-backup» (як створити й як відновити базу — docs/31-deploy.md).
# Потрібен вхід на сервер за SSH-ключем, як для deploy.sh, і node.
#
# У копії імена, пошти й посилання учасників: тека поза git і доступна лише власнику комп'ютера. На сервері скрипт нічого не змінює.
# Код виходу: 0 — свіжа копія є, 1 — не вдалося, 3 — копію взято, але сервер давно не робив нових, 4 — копія є, але стенд повідомляє про збій.
param(
  [string]$Server = 'root@45.129.97.102',
  [string]$RemoteDir = '/srv/academybooking-backup',
  [string]$Dest = 'C:\Claude\_data\academybooking-backups',
  [string]$HealthUrl = 'http://127.0.0.1:8190/booking/healthz',
  [int]$Keep = 30,
  [int]$StaleHours = 6,
  [int]$Tries = 5,         # після пробудження ноутбука мережа з'являється не одразу
  [int]$PauseSeconds = 60,
  [switch]$Quiet # без сповіщення на екрані
)
$ErrorActionPreference = 'Stop'
$logFile = Join-Path $Dest 'pull.log'
# -n: під планувальником немає консолі, і ssh інакше чекає на ввід, який ніколи не закриється
$ssh = @('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20')

function Write-Log([string]$Level, [string]$Text) {
  $line = '{0} {1} {2}' -f (Get-Date -Format s), $Level, $Text
  Write-Host $line
  Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8
}

# Журнал ніхто не читає щодня, тож про невдачу кажемо на екрані.
function Show-Problem([string]$Text) {
  if ($Quiet) { return }
  try {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $n = New-Object System.Windows.Forms.NotifyIcon
    $n.Icon = [System.Drawing.SystemIcons]::Warning
    $n.Visible = $true
    $n.ShowBalloonTip(15000, 'AcademyBooking: копія бази', $Text, [System.Windows.Forms.ToolTipIcon]::Warning)
    Start-Sleep -Seconds 12
    $n.Dispose()
  } catch { Write-Log 'УВАГА' "сповіщення не показано: $($_.Exception.Message)" }
}

# База ціла і це справді база стенду: повертає кількість заявок або кидає помилку.
function Test-Copy([string]$Path) {
  $js = "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1],{readOnly:true});" +
        "const ok=Object.values(d.prepare('PRAGMA integrity_check').get())[0];" +
        "const n=d.prepare('SELECT COUNT(*) n FROM bookings').get().n,r=d.prepare('SELECT COUNT(*) n FROM rooms').get().n;" +
        "d.close();console.log(ok+' '+n+' '+r)"
  $ErrorActionPreference = 'Continue' # stderr від node не має зупиняти скрипт раніше за наше повідомлення
  $out = [string](& node --no-warnings -e $js $Path 2>$null)
  $code = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  foreach ($s in '-wal', '-shm') { if (Test-Path -LiteralPath ($Path + $s)) { Remove-Item -LiteralPath ($Path + $s) -Force } }
  if ($code -ne 0 -or $out -notmatch '^ok (\d+) (\d+)$') { throw 'копія пошкоджена або це не база стенду' }
  $bookings = $Matches[1]
  if ([int]$Matches[2] -eq 0) { throw 'у копії немає жодного залу' }
  return $bookings
}

$exit = 0
if (-not (Test-Path -LiteralPath $Dest)) {
  New-Item -ItemType Directory -Path $Dest -Force | Out-Null
  # лише власник, адміністратори й система; за SID, бо назви груп залежать від мови Windows
  $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  & icacls $Dest /inheritance:r /grant "*${me}:(OI)(CI)F" '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Не вдалося обмежити доступ до $Dest" }
}

# Забирає найсвіжішу копію; повертає час, коли сервер її зробив.
function Get-Copy {
  $latest = "$(& ssh -n @ssh $Server "ls -1 $RemoteDir/booking-2*.sqlite 2>/dev/null | sort | tail -n 1")"
  if ($LASTEXITCODE -ne 0) { throw 'сервер не відповідає або не прийняв ключ' }
  $name = $latest.Trim().Split('/')[-1]
  if ($name -notmatch '^booking-(\d{8}-\d{4})(\d\d)?\.sqlite$') { throw "на сервері немає жодної погодинної копії в $RemoteDir" }
  $made = [datetime]::ParseExact($Matches[1], 'yyyyMMdd-HHmm', $null)
  $sum = ([string](& ssh -n @ssh $Server "sha256sum $RemoteDir/$name")).Split(' ')[0]
  if ($LASTEXITCODE -ne 0) { throw "не вдалося прочитати $name на сервері" }

  $local = Join-Path $Dest $name
  $part = "$local.part"
  Push-Location $Dest # відносне ім'я: у повному шляху scp сприймає «C:» як назву сервера
  try { & scp -q @ssh "${Server}:$RemoteDir/$name" "$name.part"; $code = $LASTEXITCODE } finally { Pop-Location }
  if ($code -ne 0) { throw "не вдалося завантажити $name" }
  try {
    if ((Get-FileHash -LiteralPath $part -Algorithm SHA256).Hash -ne $sum) { throw "$name завантажено з помилкою: контрольна сума не збігається" }
    $n = Test-Copy $part
  } catch { Remove-Item -LiteralPath $part -Force; throw }
  Move-Item -LiteralPath $part -Destination $local -Force
  Write-Log 'OK' ('{0}, {1:N1} МБ, заявок {2}, цілісність перевірено' -f $name, ((Get-Item -LiteralPath $local).Length / 1MB), $n)

  return $made
}

try {
  for ($i = 1; ; $i++) {
    try { $made = Get-Copy; break }
    catch {
      if ($i -ge $Tries) { throw }
      Write-Log 'СПРОБА' "$i з ${Tries}: $($_.Exception.Message)"
      Start-Sleep -Seconds $PauseSeconds
    }
  }

  # Старі копії прибираємо лише після вдалої нової і лише файли з точною назвою.
  Get-ChildItem -LiteralPath $Dest -File | Where-Object { $_.Name -match '^booking-\d{8}-\d{4}(\d\d)?\.sqlite$' } |
    Sort-Object Name -Descending | Select-Object -Skip $Keep | ForEach-Object { Remove-Item -LiteralPath $_.FullName }

  $age = ((Get-Date) - $made).TotalHours
  if ($age -gt $StaleHours) {
    $msg = 'сервер не робив нових копій {0:N0} год: перевірте /var/log/academybooking-backup.log' -f $age
    Write-Log 'УВАГА' $msg
    Show-Problem $msg
    $exit = 3
  }

  # Заодно питаємо сам стенд: він знає про збої фонових правил, пошти й копій, але сказати про них нікому.
  $state = [string](& ssh -n @ssh $Server "curl -fsS -m 10 $HealthUrl")
  if ($LASTEXITCODE -ne 0) { $msg = 'стенд не відповідає на перевірку стану' }
  elseif ($state -match '"problems":\[([^\]]+)\]') { $msg = "стенд повідомляє про збій: $($Matches[1] -replace '"', '')" }
  else { $msg = $null }
  if ($msg) {
    Write-Log 'УВАГА' $msg
    Show-Problem $msg
    if ($exit -eq 0) { $exit = 4 }
  }
} catch {
  Write-Log 'ПОМИЛКА' $_.Exception.Message
  Show-Problem "Сьогоднішньої копії немає: $($_.Exception.Message)"
  $exit = 1
}
exit $exit
