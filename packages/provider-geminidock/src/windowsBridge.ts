// 短文では読み上げ用ラベルだけがあり、長文では省略されたラベルと本文が並ぶ。
export const windowsQueryMatcher = String.raw`
function Test-QueryText($nodes, $text) {
  $label = $null
  $parts = foreach ($node in $nodes) {
    $item = $node.Current
    if ($item.ClassName -match 'screen-reader-user-query') { $label = $item.Name }
    else { $item.Name }
  }
  if ($parts) {
    return (($parts -join '') -creplace '\s','') -ceq ($text -creplace '\s','')
  }
  if ($label -cmatch '^(?:あなたが送信したメッセージ|You said|Your message|你说|您说|你发送的消息|您发送的消息)[:：]?\s+([\s\S]+)$') {
    return [string]::Equals($Matches[1], $text, [StringComparison]::Ordinal)
  }
  return $false
}
`;

// 配布版でも Windows 標準の PowerShell 5.1 だけで ACP を処理する。
// 指示と回答はアプリの入力欄と応答領域で受け渡し、作業フォルダーにファイルを残さない。
export const windowsBridge = String.raw`
$utf8 = [Text.UTF8Encoding]::new($false)
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), $utf8)
$project = [IO.Path]::GetFullPath($env:K3_GEMINI_PROJECT).TrimEnd('\')
$session = $null
$lastResponse = $null
$lock = [Threading.Mutex]::new($false, 'Local\K3Code-GeminiWeb-Task')
function Send-Update($update) {
  Write-Frame @{jsonrpc='2.0'; method='session/update'; params=@{sessionId=$session; update=$update}}
}
function Send-Text($text) {
  Send-Update @{sessionUpdate='agent_message_chunk'; content=@{type='text'; text=$text}}
}
function Test-Conversation($view) {
  if ($lastResponse) { return $view.response.Current.AutomationId -ceq $lastResponse }
  return $view.fresh -and !$view.query
}
# チップは末尾の名前しか持たない。メニューの選択済み項目で絶対パスも照合する。
function Confirm-Folder($window) {
  $view = Get-View $window
  if (!(Test-Blank $view) -or !$view.folder -or !(Test-Conversation $view)) { throw $setupError }
  $leaf = [IO.Path]::GetFileName($project)
  if (!$leaf -or $view.folder.Current.Name -ne $leaf) { throw $setupError }
  $menu = $view.folder.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
  $menu.Expand()
  try {
    for ($i=0; $i -lt 10; $i++) {
      Start-Sleep -Milliseconds 150
      $rows = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,
          [System.Windows.Automation.ControlType]::ListItem))
      foreach ($row in $rows) {
        if ($row.Current.ClassName -notmatch '^folder-menu-item\b') { continue }
        if (!$row.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected) { continue }
        $name = $row.Current.Name
        if (!$name.StartsWith("$leaf ", [StringComparison]::OrdinalIgnoreCase)) { throw $setupError }
        $full = $name.Substring($leaf.Length + 1).Trim()
        if ($full.StartsWith('~\')) { $full = $env:USERPROFILE + $full.Substring(1) }
        if ($full -ne $project) { throw $setupError }
        return
      }
    }
    throw $setupError
  } finally { $menu.Collapse() }
}
function Invoke-Task($window, $instruction) {
  $view = Get-View $window
  $leaf = [IO.Path]::GetFileName($project)
  if (!(Test-Blank $view) -or !(Test-Conversation $view) -or $view.folder.Current.Name -ne $leaf) { throw $setupError }
  $value = $view.edit[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
  $value.SetValue($instruction)
  for ($i=0; $i -lt 12; $i++) {
    Start-Sleep -Milliseconds 200
    $next = Get-View $window
    if (!(Test-Conversation $next) -or $next.edit.Count -ne 1 -or $next.stop.Count -or $next.folder.Current.Name -ne $leaf) { throw $setupError }
    if ($next.edit[0].Current.ClassName -match '\bql-blank\b') { continue }
    $current = $next.edit[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
    if (($current.Current.Value.Trim() -replace '\r\n?', [char]10) -cne $instruction) { throw $setupError }
    if ($next.send.Count -eq 1) {
      $next.send[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      return
    }
  }
  throw $setupError
}
# 別の会話に切り替えたあとで、他の回答を取り込んだり停止したりしない。
${windowsQueryMatcher}
function Test-Request($view, $text, $responseId) {
  if (!$view.query -or $view.prior.Current.AutomationId -cne $lastResponse) { return $false }
  if ($responseId -and $view.response.Current.AutomationId -cne $responseId) { return $false }
  $nodes = $view.query.FindAll([System.Windows.Automation.TreeScope]::Descendants,
    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Text))
  return Test-QueryText $nodes $text
}

function Stop-Task($window, $text, $responseId) {
  try {
    $view = Get-View $window
    if ($view.stop.Count -eq 1 -and (Test-Request $view $text $responseId)) {
      $view.stop[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      Start-Sleep -Milliseconds 450
      $after = Get-View $window
      if ($after.cancelPrompt -and $after.confirm) {
        $after.confirm.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      }
      for ($i=0; $i -lt 5; $i++) {
        Start-Sleep -Milliseconds 500
        $after = Get-View $window
        if (!$after.stop.Count -and (Test-Request $after $text $responseId)) { return }
      }
    }
  } catch {}
  Send-Update @{sessionUpdate='notice'; severity='warning'; title='Check Gemini on Windows. The task may still be running.'}
}
function Start-Task($request) {
  $window = Get-GeminiWindow
  if (!$window) { throw $setupError }
  $blocks = foreach ($part in $request.prompt) {
    if ($part.type -ne 'text') { throw $setupError }
    $part.text
  }
  $text = ($blocks -join [char]10).Trim() -replace '\r\n?', [char]10
  if (!$text) { throw $setupError }
  Confirm-Folder $window
  Invoke-Task $window $text
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $responseId = $null
  $shown = ''
  $missing = 0
  while ($clock.Elapsed.TotalHours -lt 8) {
    if ($pending.Wait(1200)) {
      $line = $pending.Result
      if ($null -eq $line) { exit }
      $script:pending = $reader.ReadLineAsync()
      $incoming = ConvertFrom-Json -InputObject $line
      if ($incoming.method -eq 'session/cancel' -and $incoming.params.sessionId -eq $session) {
        Stop-Task $window $text $responseId
        return @{stopReason='cancelled'}
      }
      if ($null -ne $incoming.id) {
        Write-Frame @{jsonrpc='2.0'; id=$incoming.id; error=@{code=-32600; message=$busyError}}
      }
    }
    try { $view = Get-View $window } catch { throw $resultError }
    if (!(Test-Request $view $text $responseId)) {
      if (++$missing -gt 12) { throw $resultError }
      continue
    }
    $missing = 0
    if (!$view.response) {
      if (!$view.stop.Count -and $clock.Elapsed.TotalSeconds -gt 30) { throw $resultError }
      continue
    }
    $responseId = $view.response.Current.AutomationId
    $doc = $view.document.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern)
    $answer = $doc.RangeFromChild($view.response).GetText(-1).Trim()
    if (!$answer) {
      if (!$view.stop.Count -and $clock.Elapsed.TotalSeconds -gt 30) { throw $resultError }
      continue
    }
    if ($view.stop.Count) {
      $end = $answer.LastIndexOf([char]10)
      if ($end -gt $shown.Length -and $answer.StartsWith($shown,[StringComparison]::Ordinal)) {
        Send-Text $answer.Substring($shown.Length,$end-$shown.Length)
        $shown = $answer.Substring(0,$end)
      }
      continue
    }
    if ($answer.StartsWith($shown,[StringComparison]::Ordinal)) {
      if ($answer.Length -gt $shown.Length) { Send-Text $answer.Substring($shown.Length) }
    } else { Send-Text "$nl$nl$answer" }
    $script:lastResponse = $responseId
    return @{stopReason='end_turn'}
  }
  throw $resultError
}

$nl = [Environment]::NewLine
$setupError = 'Open an empty Gemini task on Windows and attach this project folder. Leave the input box empty.'
$busyError = 'Another Gemini task is running on Windows. Wait for it to finish.'
$resultError = 'Gemini did not return a complete result. Check the task on Windows.'
$pending = $reader.ReadLineAsync()
while ($null -ne ($line = $pending.GetAwaiter().GetResult())) {
  $pending = $reader.ReadLineAsync()
  $req = ConvertFrom-Json -InputObject $line
  if ($null -eq $req.id) { continue }
  $params = $req.params
  $response = @{jsonrpc='2.0'; id=$req.id}
  try {
    switch ($req.method) {
      'initialize' { $response.result = @{protocolVersion=1; agentCapabilities=@{}; authMethods=@()} }
      'session/new' {
        $session = [Guid]::NewGuid().ToString()
        $lastResponse = $null
        $response.result = @{sessionId=$session; models=@{currentModelId='default'; availableModels=@(@{modelId='default'; name='Gemini Task'})}}
      }
      'session/set_model' {
        if (!$session -or $params.sessionId -ne $session -or $params.modelId -ne 'default') { throw $setupError }
        $response.result = @{}
      }
      'session/prompt' {
        if (!$session -or $params.sessionId -ne $session) { throw $setupError }
        try { $held = $lock.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held = $true }
        if (!$held) { throw $busyError }
        try { $response.result = Start-Task $params } finally { $lock.ReleaseMutex() }
      }
      default { $response.error = @{code=-32601; message='Method not found'} }
    }
  } catch {
    $detail = $_.Exception.Message
    if ($detail -notin @($setupError,$busyError,$resultError)) { $detail = $setupError }
    $response.error = @{code=-32603; message=$detail}
  }
  Write-Frame $response
}
`;
