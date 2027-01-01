// 一つのウィンドウを使う。入力と会話の読み取りだけを直列化し、回答の生成中は解放する。
export const windowsChats = String.raw`
function Enter-UI([int]$wait = 30000) {
  try { $script:held = $lock.WaitOne($wait) }
  catch [Threading.AbandonedMutexException] { $script:held = $true }
}
function Exit-UI {
  if ($held) { $lock.ReleaseMutex(); $script:held = $false }
}

function Get-ChatId($element) {
  if (!$element) { return }
  $url = $element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value
  if ($url -cmatch '^https://gemini\.google\.com/((?:u/\d+/)?app/[\w-]{8,80})(?:[?#].*)?$') { return $Matches[1] }
}
function Test-Managed($view) {
  $id = Get-ChatId $view.document
  if (!$id) { return $false }
  $event = $null
  if (![Threading.EventWaitHandle]::TryOpenExisting("Local\K3Gemini/$id",[ref]$event)) { return $false }
  $event.Dispose()
  return $true
}
function Test-Switch($view) {
  if ($view.settings -or $view.signedOut -or $view.draft -or $view.cancelPrompt) { return $false }
  # 画面の再構築で確認カードの識別子が変わるため、回答が届くまで切り替えない。
  if ($view.cards.Count) { return $false }
  return (Test-Blank $view) -or ((Test-Managed $view) -and $view.stop.Count -eq 1)
}

# 先行タスクが回答を待っている間は、新しい依頼をまだ入力しない。
function Wait-Dispatch($window) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while ($clock.Elapsed.TotalHours -lt 8) {
    if (Test-Cancel) { return $false }
    if (!$held) {
      Enter-UI 1500
      if (!$held) { continue }
    }
    $v = Get-View $window
    if (!$v.cards.Count -or !(Test-Managed $v)) { return !(Test-Cancel) }
    Exit-UI
    $null = $pending.Wait(1200)
  }
  throw $busyError
}

function Select-Chat($window,$id) {
  $v = Get-View $window
  if (!$id -or (Get-ChatId $v.document) -ceq $id) { return $v }
  if (!(Test-Switch $v)) { return @{blocked=$true} }
  $open = $v.sidebar
  try {
    if ($open) {
      $open.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand()
      Start-Sleep -Milliseconds 350
    }
    foreach ($row in (Get-Items $window ([System.Windows.Automation.ControlType]::Hyperlink))) {
      if ($row.Current.ClassName -notmatch '(?:^|\s)gem-nav-list-item(?:\s|$)' -or (Get-ChatId $row) -cne $id) { continue }
      if (!(Test-Switch (Get-View $window))) { return @{blocked=$true} }
      $row.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      $null = Wait-View $window {param($next) (Get-ChatId $next.document) -ceq $id -and $next.query}
      break
    }
  } finally {
    if ($open) {
      $close = (Get-View $window).closeBar
      if ($close) { $close.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Collapse() }
    }
  }
  $v = Get-View $window
  if ((Get-ChatId $v.document) -ceq $id) { return $v }
}
`;
