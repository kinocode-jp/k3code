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
# 別の会話に切り替えたあとで、他の回答を取り込んだり停止したりしない。
function Get-RequestChat($view, $text, $responseId) {
  $id = Get-ChatId $view.document
  $expected = if ($chat) { $chat } else { $lastChat }
  if (!$id -or !$view.query -or ($expected -and $id -cne $expected)) { return }
  if (!$expected -and ($known -ccontains $id -or ($folder -and $view.folder -and $view.folder.Current.Name -ne [IO.Path]::GetFileName($folder)))) { return }
  if ($responseId -and $view.response.Current.AutomationId -cne $responseId) { return }
  # Gemini は依頼の URL をリンクに変える。リンクの文字は Text としては現れない。
  $type = [System.Windows.Automation.AutomationElement]::ControlTypeProperty
  $nodes = $view.query.FindAll([System.Windows.Automation.TreeScope]::Descendants,
    [System.Windows.Automation.OrCondition]::new(
      [System.Windows.Automation.PropertyCondition]::new($type,[System.Windows.Automation.ControlType]::Text),
      [System.Windows.Automation.PropertyCondition]::new($type,[System.Windows.Automation.ControlType]::Hyperlink)))
  $prior = $view.prior.Current.AutomationId
  if ($prior -ceq $lastResponse) {
    if (Test-QueryText $nodes $text) { return $id }
  } elseif (Test-QuestionReply $nodes $prior) { return $id }
}

function Test-Conversation($view) {
  if ($lastResponse) { return $lastChat -and (Get-ChatId $view.document) -ceq $lastChat -and $view.response.Current.AutomationId -ceq $lastResponse }
  return $view.fresh -and !$view.query
}
function Test-Managed($view) {
  $id = Get-ChatId $view.document
  if (!$id) { return $false }
  $event = $null
  if (![Threading.EventWaitHandle]::TryOpenExisting("Local\K3Gemini/$id",[ref]$event)) { return $false }
  $event.Dispose()
  return $true
}
function Test-Switch($view, [bool]$leaveApproval = $false) {
  if ($view.settings -or $view.signedOut -or $view.draft -or $view.cancelPrompt) { return $false }
  if ($view.cards.Count) {
    # 保存された会話で、操作を判別できる承認だけを残して離れる。入力途中の質問には触れない。
    if (!$leaveApproval -or $view.fresh -or !$view.query -or !(Get-ChatId $view.document)) { return $false }
    $card = Read-Card $view
    return !$card.qa -and $card.labels.Count -ge 2
  }
  return (Test-Blank $view) -or ((Test-Managed $view) -and $view.stop.Count -eq 1)
}

# 質問や未確定の画面では、先行タスクが入力を処理できるようロックを解放する。
function Wait-Dispatch($window) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while ($clock.Elapsed.TotalHours -lt 8) {
    if (Test-Cancel) { return $false }
    if (!$held) {
      Enter-UI 1500
      if (!$held) { continue }
    }
    $v = Wait-View $window {param($v) $v.edit.Count -or $v.stop.Count -or $v.cards.Count -or $v.signedOut}
    if (!$v.cards.Count -or !(Test-Managed $v) -or (Test-Switch $v $true)) {
      if (Test-Cancel) { return $false }
      return $v
    }
    Exit-UI
    $null = $pending.Wait(1200)
  }
  throw $busyError
}

function Select-Chat($window,$id) {
  $v = Get-View $window
  if (!$id -or (Get-ChatId $v.document) -ceq $id) { return $v }
  # 定期確認では表示中の承認から離れず、回答待ちの会話が別の処理を遮らないようにする。
  $explicit = $reply -or $cancelled
  if (!$explicit -and $asking -and (Test-Managed $v)) { return @{blocked=$true} }
  if (!(Test-Switch $v $explicit)) { return @{blocked=$true} }
  $open = $v.sidebar
  try {
    if ($open) {
      $open.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand()
      Start-Sleep -Milliseconds 350
    }
    foreach ($row in (Get-Items $window ([System.Windows.Automation.ControlType]::Hyperlink))) {
      if ($row.Current.ClassName -notmatch '(?:^|\s)gem-nav-list-item(?:\s|$)' -or (Get-ChatId $row) -cne $id) { continue }
      if (!(Test-Switch (Get-View $window) $explicit)) { return @{blocked=$true} }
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
  if ((Get-ChatId $v.document) -ceq $id) { $v.switched = $true; return $v }
}
`;
