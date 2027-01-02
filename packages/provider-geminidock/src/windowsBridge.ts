import { windowsChats } from "./windowsChats.ts";
import { appModels, defaultModel } from "./models.ts";
import { windowsTask } from "./windowsTask.ts";

// 短文では読み上げ用ラベルだけがあり、長文では省略されたラベルと本文が並ぶ。
export const windowsText = String.raw`
function Convert-TaskText([string]$text) {
  return $text.Trim() -replace '\r\n?', [char]10
}

function Get-QueryText($nodes) {
  $label = $null
  $plain = $false
  $parts = foreach ($node in $nodes) {
    $item = $node.Current
    if ($item.ClassName -match 'screen-reader-user-query') { $label = $item.Name; continue }
    if ($item.ControlType.ProgrammaticName -ne 'ControlType.Hyperlink') { $plain = $true }
    $item.Name
  }
  $spoken = if ($label -cmatch '^(?:あなたが送信したメッセージ|You said|Your message|你说|您说|你发送的消息|您发送的消息)[:：]?\s+([\s\S]+)$') { $Matches[1] }
  # 短文のリンクだけが要素として現れても、ラベルにある残りの文を落とさない。
  if ($parts -and ($plain -or !$spoken -or @($parts | Where-Object { !$spoken.Contains($_) }).Count)) {
    return @{body=$true;text=($parts -join ' ')}
  }
  if ($spoken) { return @{text=$spoken} }
}

function Test-QueryText($nodes, $text) {
  $query = Get-QueryText $nodes
  if (!$query) { return $false }
  if ($query.body) { return ($query.text -creplace '\s','') -ceq ($text -creplace '\s','') }
  return [string]::Equals(($query.text -creplace '\s+', ' '), ($text -creplace '\s+', ' '), [StringComparison]::Ordinal)
}

function Get-ResponseId($view) {
  # 質問が消えた直後は、選択結果の発言より先に元の応答だけが残ることがある。
  if ($follow.prior -and $answered.prior -cne $follow.prior) { return }
  return $view.response.Current.AutomationId
}

function Test-QuestionReply($nodes, $prior) {
  # Gemini は選択結果を自動で次のユーザー発言として追加する。
  if (!$chat -or !$prior) { return $false }
  if ($prior -ceq $answered.prior) { return Test-QueryText $nodes $answered.text }
  if ($prior -cne $follow.prior -or !$follow.question) { return $false }
  $query = Get-QueryText $nodes
  if (!$query) { return $false }
  $line = $query.text.Trim() -replace '\s+', ' '
  if ($line -notmatch '^(?:1\s*件の質問に回答しました|Answered 1 question|1 question answered|已回答\s*1\s*个问题)\s+(.+)$') { return $false }
  $tail = $Matches[1]
  $question = $follow.question.Trim() -replace '\s+', ' '
  if (!$tail.StartsWith($question+' ',[StringComparison]::Ordinal)) { return $false }
  if ($follow.choice -and $tail -cne ($question+' '+($follow.choice -replace '\s+', ' '))) { return $false }
  $script:answered = @{prior=$prior;text=$line}
  return $true
}`;

export const windowsTurn = String.raw`
$renderLimit = 240
function Invoke-Task($window, $instruction, $folder) {
  $view = Get-View $window
  $leaf = [IO.Path]::GetFileName($folder)
  if (!(Test-Model $view) -or !(Test-Blank $view) -or !(Test-Conversation $view) -or $view.folder.Current.Name -ne $leaf) { throw $setupError }
  $value = $view.edit[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
  if (Test-Cancel) { return $false }
  # 背景の Gemini では入力後も古い画面が残る。入力と送信は一度ずつに限る。
  $value.SetValue($instruction)
  $timer = [Diagnostics.Stopwatch]::StartNew()
  while ($timer.Elapsed.TotalSeconds -lt $renderLimit) {
    $delay = if ($timer.Elapsed.TotalSeconds -lt 3) { 200 } else { 1200 }
    $null = $pending.Wait($delay)
    if (Test-Cancel) { break }
    $next = Get-View $window
    if ($next.settings -or $next.cards.Count -or !(Test-Model $next) -or !(Test-Conversation $next) -or $next.edit.Count -ne 1 -or $next.stop.Count -or $next.folder.Current.Name -ne $leaf) { throw $setupError }
    if (!$view.edit[0].Equals($next.edit[0]) -or !$view.folder.Equals($next.folder)) { throw $setupError }
    if ($next.edit[0].Current.ClassName -match '\bql-blank\b') { continue }
    $current = $next.edit[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
    if (![string]::Equals((Convert-TaskText $current.Current.Value),$instruction,[StringComparison]::Ordinal)) { throw $setupError }
    if ($next.send.Count -eq 1) {
      $button = $next.send[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
      if (Test-Cancel) { break }
      if ($timer.Elapsed.TotalSeconds -ge $renderLimit) { throw $setupError }
      $button.Invoke()
      return $true
    }
  }
  if ($cancelled) {
    # 中止後にユーザーが変更した下書きには触れない。
    try {
      $n = Get-View $window
      if (!$n.settings -and !$n.stop.Count -and !$n.cards.Count -and (Test-Conversation $n) -and $n.edit.Count -eq 1 -and
          $view.edit[0].Equals($n.edit[0]) -and $view.folder.Equals($n.folder) -and $n.folder.Current.Name -eq $leaf -and
          [string]::Equals($value.Current.Value,$instruction,[StringComparison]::Ordinal)) {
        $value.SetValue('')
        return $false
      }
    } catch {}
    Send-Update @{sessionUpdate='notice';severity='warning';title=$setupError}
    return $false
  }
  throw $setupError
}
function Stop-Task($window, $text, $responseId) {
  try {
    $view = Get-View $window
    if ($view.stop.Count -eq 1 -and (Get-RequestChat $view $text $responseId)) {
      $view.stop[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      Start-Sleep -Milliseconds 450
      $after = Get-View $window
      if ($after.cancelPrompt -and $after.confirm) {
        $after.confirm.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      }
      for ($i=0; $i -lt 5; $i++) {
        Start-Sleep -Milliseconds 500
        $after = Get-View $window
        if (!$after.stop.Count -and (Get-RequestChat $after $text $responseId)) { return }
      }
    }
  } catch {}
  Send-Update @{sessionUpdate='notice'; severity='warning'; title='Check Gemini on Windows. The task may still be running.'}
}
function Test-Cancel {
  if ($cancelled) { return $true }
  while ($pending.IsCompleted) {
    $line = $pending.Result
    if ($null -eq $line) { exit }
    $script:pending = $reader.ReadLineAsync()
    $incoming = ConvertFrom-Json -InputObject $line
    if ($incoming.method -eq 'session/cancel' -and $incoming.params.sessionId -eq $session) {
      $script:cancelled = $true
      return $true
    }
    if (!$incoming.method) {
      if ($asking -and $incoming.id -ceq $asking) { $script:reply = $incoming }
      continue
    }
    if ($null -ne $incoming.id) {
      Write-Frame @{jsonrpc='2.0'; id=$incoming.id; error=@{code=-32600; message=$busyError}}
    }
  }
  return $false
}
# ACP で 1 ブロックが切り詰められないよう、UTF-16 の文字境界で分割する。
function Send-Answer($answer,$shown,$id) {
  $append = $answer.StartsWith($shown,[StringComparison]::Ordinal)
  $i = if ($append) { $shown.Length } else { 0 }
  while ($i -lt $answer.Length) {
    $n = [Math]::Min(65536,$answer.Length-$i)
    if ($i+$n -lt $answer.Length -and [char]::IsHighSurrogate($answer[$i+$n-1])) { $n-- }
    $block = @{type='text';text=$answer.Substring($i,$n)}
    if ($append) {
      Send-Update @{sessionUpdate='agent_message_chunk';messageId=$id;content=$block}
    } else {
      Send-Update @{sessionUpdate='agent_message';messageId=$id;content=@($block)}
      $append = $true
    }
    $i += $n
  }
}
function Start-Task($request) {
  Enter-UI
  if (!$held) { throw $busyError }
  if (Test-Cancel) { return @{stopReason='cancelled'} }
  $window = Open-Gemini
  if (!$window) { throw $setupError }
  $blocks = foreach ($part in $request.prompt) {
    if ($part.type -ne 'text') { throw $setupError }
    $part.text
  }
  $text = Convert-TaskText ($blocks -join [char]10)
  if (!$text) { throw $setupError }
  $ready = Wait-Dispatch $window
  if (!$ready) { return @{stopReason='cancelled'} }
  $known = @(Open-Task $window $ready)
  if (Test-Cancel) { return @{stopReason='cancelled'} }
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
  if ($hostEnv) { $text = Convert-TaskText ((Open-Relay) + $text) }
  # フォルダーやモデルを選んでいる間に中止された場合は、入力前に止める。
  if (Test-Cancel) { return @{stopReason='cancelled'} }
  if (!(Invoke-Task $window $text $folder)) { return @{stopReason='cancelled'} }
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $responseId = $null
  $shown = ''
  $messageId = [Guid]::NewGuid().ToString()
  $missing = 0
  $progress = [TimeSpan]::Zero
  $final = $null
  $delay = 400
  while ($clock.Elapsed.TotalHours -lt 24 -and ($clock.Elapsed - $progress).TotalHours -lt 8) {
    if ($chat) { Exit-UI }
    if (!$cancelled) { $null = $pending.Wait($delay) }
    $previous = $final
    $final = $null
    # 他のタスクとの競合、確認画面、読み取り失敗では従来の間隔に戻す。
    $delay = 1200
    $null = Test-Cancel
    if (!$held) {
      Enter-UI 1500
      if (!$held) {
        if (!$cancelled) { continue }
        Send-Update @{sessionUpdate='notice'; severity='warning'; title='Check Gemini on Windows. The task may still be running.'}
        return @{stopReason='cancelled'}
      }
    }
    try { $view = Select-Chat $window $chat } catch { $view = $null }
    if (Test-Cancel) {
      Stop-Task $window $text $responseId
      return @{stopReason='cancelled'}
    }
    if ($view.blocked) { continue }
    $matched = if ($view) { Get-RequestChat $view $text $responseId }
    if (!$matched) {
      # 送信直後は元の入力画面が数分間残ることがある。追跡済みの会話には適用しない。
      if (!$chat -and $view -and (Test-Conversation $view)) {
        if ($clock.Elapsed.TotalSeconds -ge $renderLimit) { throw $resultError }
        continue
      }
      if (++$missing -gt 12) { throw $resultError }
      continue
    }
    $missing = 0
    if (!$chat) {
      $progress = $clock.Elapsed
      $script:chat = $matched
      $script:lease = [Threading.EventWaitHandle]::new($true,'ManualReset',"Local\K3Gemini/$chat")
    }
    if (Sync-Card $view) {
      $progress = $clock.Elapsed
      $responseId = $null
      continue
    }
    $responseId = Get-ResponseId $view
    if (!$view.switched -and ($clock.Elapsed - $progress).TotalSeconds -lt 20) { $delay = 400 }
    if (!$responseId) {
      if (!$view.stop.Count -and ($clock.Elapsed - $progress).TotalSeconds -gt 30) { throw $resultError }
      continue
    }
    $doc = $view.document.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern)
    $answer = Convert-TaskText ($doc.RangeFromChild($view.response).GetText(-1))
    # 画面取得後に権限確認が現れた場合も、選択肢を本文として配信しない。
    if ($answer -match $permissionAction -and (Get-PermissionBanners $view.response)) { continue }
    if (!$answer -or $answer -eq [string][char]0xfffc) {
      if (!$view.stop.Count -and ($clock.Elapsed - $progress).TotalSeconds -gt 30) { throw $resultError }
      continue
    }
    # 表示は改行や確定を待たない。末尾の書き直しは同じメッセージを置換する。
    if (![string]::Equals($answer,$shown,[StringComparison]::Ordinal)) {
      Send-Answer $answer $shown $messageId
      $shown = $answer
      $progress = $clock.Elapsed
    }
    # 生成停止後、同じ本文を連続して確認した時だけ完了する。
    if ($view.stop.Count) { continue }
    if (![string]::Equals($previous,$answer,[StringComparison]::Ordinal)) { $final = $answer; continue }
    $script:lastChat = $chat
    $script:lastResponse = $responseId
    $context = "$history$nl" + "User: $requestText$nl" + "Assistant: $answer"
    $script:history = $context.Substring([Math]::Max(0, $context.Length - 32000))
    return @{stopReason='end_turn'}
  }
  throw $timeoutError
}

`;

// 配布版でも Windows 標準の PowerShell 5.1 だけで ACP を処理する。
// 指示と回答はアプリの入力欄と応答領域で受け渡す。
export const windowsBridge = String.raw`
$utf8 = [Text.UTF8Encoding]::new($false)
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), $utf8)
$project = [IO.Path]::GetFullPath($env:K3_GEMINI_PROJECT).TrimEnd('\')
$session = $null
$lastResponse = $null
$relay = $null
$hostEnv = if ($env:K3_HOST_ENV) { ConvertFrom-Json -InputObject $env:K3_HOST_ENV }
$lock = [Threading.Mutex]::new($false, 'Local\K3Code-GeminiWeb-Task')
function Send-Update($update) {
  Write-Frame @{jsonrpc='2.0'; method='session/update'; params=@{sessionId=$session; update=$update}}
}
${windowsTask}
${windowsChats}
${windowsText}
${windowsTurn}
$nl = [string][char]10
$models = ConvertFrom-Json '${JSON.stringify([defaultModel, ...appModels])}'
$modelError = 'Gemini could not switch models or send the request.'
$folderError = "Gemini could not use this project's folder. Check that Gemini management lists it as connected."
$setupError = 'Open an empty Gemini task on Windows and attach this project folder. Leave the input box empty.'
$blankError = "Gemini's window is blank. Bring it to the front once on Windows, then try again."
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
        $lastChat = $null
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
        $cancelled = $false
        $follow = $null
        $answered = $null
        $chat = $null
        $lease = $null
        try { $response.result = Start-Task $params } finally {
          Withdraw-Card
          if ($lease) { $lease.Dispose() }
          Exit-UI
          Close-Relay
        }
      }
      default { $response.error = @{code=-32601; message='Method not found'} }
    }
  } catch {
    # 画面の文だけでは失敗した箇所が分からない。例外の文は依頼の内容を含みうるので、種類と場所だけを残す。
    [Console]::Error.WriteLine("$($_.Exception.GetBaseException().GetType().FullName) $($_.ScriptStackTrace -replace '\r?\n',' < ')")
    $detail = $_.Exception.Message
    if ($detail -notin @($setupError,$blankError,$busyError,$resultError,$folderError,$modelError,$timeoutError)) { $detail = $setupError }
    $response.error = @{code=-32603; message=$detail}
  }
  Write-Frame $response
}
`;
