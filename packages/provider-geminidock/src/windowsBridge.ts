import { appModels, defaultModel } from "./models.ts";
import { windowsTask } from "./windowsTask.ts";

// 短文では読み上げ用ラベルだけがあり、長文では省略されたラベルと本文が並ぶ。
export const windowsText = String.raw`
function Convert-TaskText([string]$text) {
  return $text.Trim() -replace '\r\n?', [char]10
}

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
    $prompt = $Matches[1] -creplace '\s+', ' '
    return [string]::Equals($prompt, ($text -creplace '\s+', ' '), [StringComparison]::Ordinal)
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
${windowsTask}
${windowsText}
function Invoke-Task($window, $instruction, $folder) {
  $view = Get-View $window
  $leaf = [IO.Path]::GetFileName($folder)
  if (!(Test-Model $view) -or !(Test-Blank $view) -or !(Test-Conversation $view) -or $view.folder.Current.Name -ne $leaf) { throw $setupError }
  $value = $view.edit[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
  $value.SetValue($instruction)
  for ($i=0; $i -lt 12; $i++) {
    Start-Sleep -Milliseconds 200
    $next = Get-View $window
    if ($next.settings -or !(Test-Model $next) -or !(Test-Conversation $next) -or $next.edit.Count -ne 1 -or $next.stop.Count -or $next.folder.Current.Name -ne $leaf) { throw $setupError }
    if ($next.edit[0].Current.ClassName -match '\bql-blank\b') { continue }
    $current = $next.edit[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
    if ((Convert-TaskText $current.Current.Value) -cne $instruction) { throw $setupError }
    if ($next.send.Count -eq 1) {
      $next.send[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      return
    }
  }
  throw $setupError
}
# 別の会話に切り替えたあとで、他の回答を取り込んだり停止したりしない。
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
function Test-Cancel {
  while ($pending.IsCompleted) {
    $line = $pending.Result
    if ($null -eq $line) { exit }
    $script:pending = $reader.ReadLineAsync()
    $incoming = ConvertFrom-Json -InputObject $line
    if ($incoming.method -eq 'session/cancel' -and $incoming.params.sessionId -eq $session) {
      return $true
    }
    if ($null -ne $incoming.id) {
      Write-Frame @{jsonrpc='2.0'; id=$incoming.id; error=@{code=-32600; message=$busyError}}
    }
  }
  return $false
}
function Start-Task($request) {
  $window = Get-GeminiWindow
  if (!$window) { throw $setupError }
  $blocks = foreach ($part in $request.prompt) {
    if ($part.type -ne 'text') { throw $setupError }
    $part.text
  }
  $text = Convert-TaskText ($blocks -join [char]10)
  if (!$text) { throw $setupError }
  Open-Task $window
  $folder = Confirm-Folder $window
  Select-Model $window
  $requestText = $text
  if (!$lastResponse -and $history) {
    $text = "Previous messages (context only):$nl$history$nl" + "Current request:$nl$text"
  }
  if ($folder -ne $project) {
    $relative = $project.Substring($folder.Length + 1)
    $text = "Work only in the subfolder $relative of the attached folder.$nl$text"
  }
  # フォルダーやモデルを選んでいる間に中止された場合は、入力前に止める。
  if (Test-Cancel) { return @{stopReason='cancelled'} }
  Invoke-Task $window $text $folder
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $responseId = $null
  $shown = ''
  $missing = 0
  $progress = [TimeSpan]::Zero
  while ($clock.Elapsed.TotalHours -lt 24 -and ($clock.Elapsed - $progress).TotalHours -lt 8) {
    if ($pending.Wait(1200) -and (Test-Cancel)) {
      Stop-Task $window $text $responseId
      return @{stopReason='cancelled'}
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
    $answer = Convert-TaskText ($doc.RangeFromChild($view.response).GetText(-1))
    if (!$answer) {
      if (!$view.stop.Count -and $clock.Elapsed.TotalSeconds -gt 30) { throw $resultError }
      continue
    }
    if ($view.stop.Count) {
      $end = $answer.LastIndexOf([char]10)
      if ($end -gt $shown.Length -and $answer.StartsWith($shown,[StringComparison]::Ordinal)) {
        $progress = $clock.Elapsed
        Send-Text $answer.Substring($shown.Length,$end-$shown.Length)
        $shown = $answer.Substring(0,$end)
      }
      continue
    }
    if ($answer.StartsWith($shown,[StringComparison]::Ordinal)) {
      if ($answer.Length -gt $shown.Length) { Send-Text $answer.Substring($shown.Length) }
    } else { Send-Text "$nl$nl$answer" }
    $script:lastResponse = $responseId
    $context = "$history$nl" + "User: $requestText$nl" + "Assistant: $answer"
    $script:history = $context.Substring([Math]::Max(0, $context.Length - 32000))
    return @{stopReason='end_turn'}
  }
  throw $timeoutError
}

$nl = [string][char]10
$models = ConvertFrom-Json '${JSON.stringify([defaultModel, ...appModels])}'
$modelError = 'Gemini could not switch models or send the request.'
$folderError = "Gemini could not use this project's folder. Check that Gemini management lists it as connected."
$setupError = 'Open an empty Gemini task on Windows and attach this project folder. Leave the input box empty.'
$busyError = 'Another Gemini task is running on Windows. Wait for it to finish.'
$timeoutError = 'The task did not finish in time. It may still be running in Gemini.'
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
        $model = 'default'
        $history = ''
        $available = foreach ($id in $models) { @{modelId=$id; name=$(if ($id -eq 'default') { 'Gemini Task' } else { $id })} }
        $response.result = @{sessionId=$session; models=@{currentModelId=$model; availableModels=@($available)}}
      }
      'session/set_model' {
        if (!$session -or $params.sessionId -ne $session -or $params.modelId -cnotin $models) { throw $modelError }
        $model = $params.modelId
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
    if ($detail -notin @($setupError,$busyError,$resultError,$folderError,$modelError,$timeoutError)) { $detail = $setupError }
    $response.error = @{code=-32603; message=$detail}
  }
  Write-Frame $response
}
`;
