// 確認は会話と質問内容、選択肢がすべて同じときだけ、利用者の選んだ項目を実行する。
export const windowsCards = String.raw`
function Read-Card($v) {
  try { return Read-VisibleCard $v } catch { return @{key='unreadable'} }
}
function Read-VisibleCard($v) {
  if (!$v.cards.Count) { return }
  if ($v.cards.Count -ne 1) { return @{key='ambiguous'} }
  $card = $v.cards[0]
  $parent = $card
  for ($i=0; $i -lt 6 -and $parent; $i++) {
    $parent = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($parent)
    if ($parent.Current.ClassName -match '\bchat-container\b' -or $parent.Current.ControlType -eq [System.Windows.Automation.ControlType]::Window) { break }
    if ($parent.Current.AutomationId -like 'model-response-message-content*' -or
        $parent.Current.ControlType -eq [System.Windows.Automation.ControlType]::Document) { return @{key='untrusted'} }
  }
  if (!$parent -or $i -eq 6) { return @{key='untrusted'} }
  $qa = $card.Current.ClassName -match '\bqa-card\b'
  $labels = @()
  $actions = @()
  $lines = @()
  $manual = $false
  $question = $null
  $send = @()
  $selected = @()
  $nodes = $card.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
  foreach ($node in $nodes) {
    $c = $node.Current
    $name = $c.Name.Trim()
    if ($qa -and $c.ClassName -match '^card-options') { $question = $name }
    if ($c.ControlType -eq [System.Windows.Automation.ControlType]::Text -and $name) { $lines += $name }
    if ($c.ControlType -eq [System.Windows.Automation.ControlType]::Edit -and
        $node.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value) { $manual = $true }
    if (!$c.IsEnabled -or !$name) { continue }
    if ($qa -and $c.ClassName -match '^option-row single-select\b') {
      if ($node.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected) { $selected += $name }
    } elseif ($c.ControlType -eq [System.Windows.Automation.ControlType]::Button) {
      if ($qa) {
        if ($name -match '^(送信|Send|Submit|发送|提交)$') { $send += $node }
        continue
      }
      if ($name -match '^(閉じる|Close|关闭)$') { continue }
    } else { continue }
    $labels += $name
    $actions += $node
  }
  $message = ($lines | Select-Object -Unique) -join $nl
  if ($qa -and $lines.Count -eq 2 -and $lines[0].StartsWith($lines[1])) { $message = $lines[0] }
  $key = ConvertTo-Json @($card.GetRuntimeId(),$card.Current.ClassName,$question,$message,$labels) -Compress -Depth 4
  if ($manual -or !$message -or $labels.Count -lt 2 -or $labels.Count -ne @($labels | Select-Object -Unique).Count) {
    return @{key='manual:'+$key;question=$question}
  }
  return @{key=$key;question=$question;message=$message;labels=$labels;actions=$actions;qa=$qa;send=$send;selected=$selected}
}
function Withdraw-Card {
  if ($asking) { Write-Frame @{jsonrpc='2.0';method='_geminidock/confirmation_withdrawn';params=@{requestId=$asking}} }
  $script:asking = $null
  $script:reply = $null
  $script:cardKey = $null
}
function Card-Notice {
  Send-Update @{sessionUpdate='notice';severity='warning';title='Gemini is waiting for your confirmation. Open Gemini on Windows.'}
}
function Sync-Card($view) {
  $card = Read-Card $view
  if (!$card) { Withdraw-Card; return $false }
  $prior = $view.response.Current.AutomationId
  # 質問が先に表示された場合、回答を追跡できるまで選択肢を出さない。
  if ($card.qa -and $card.question -and !$prior) {
    # 初回だけ進捗として扱い、以降は応答待ちのタイムアウトを適用する。
    if ($cardKey -eq 'pending') { return $false }
    Withdraw-Card
    $script:cardKey = 'pending'
    return $true
  }
  if ($card.question -and $prior) {
    if ($prior -cne $follow.prior -or $card.question -cne $follow.question) {
      $script:follow = @{prior=$prior;question=$card.question}
    }
  }
  $key = if ($card.qa) { $prior + '|' + $card.key } else { $card.key }
  if ($key -cne $cardKey) {
    Withdraw-Card
    $script:cardKey = $key
    if (!$card.labels -or $card.selected.Count -or ($card.qa -and !$card.question)) { Card-Notice; return $true }
    $script:asking = 'confirm-' + [Guid]::NewGuid().ToString()
    $field = @{type='string';title='Gemini';enum=$card.labels}
    $schema = @{type='object';required=@('answer');properties=@{answer=$field}}
    Write-Frame @{jsonrpc='2.0';id=$asking;method='elicitation/create';params=@{sessionId=$session;mode='form';message=$card.message;requestedSchema=$schema}}
  }
  if ($reply) {
    $answer = $reply.result.content.answer
    $ok = $reply.result.action -ceq 'accept' -and $answer -is [string] -and $answer -cin $card.labels
    $script:reply = $null
    $script:asking = $null
    if (!$ok -or $card.selected.Count) { Card-Notice; return $true }
    try {
      if (!(Get-RequestChat $view $text $responseId)) { throw $resultError }
      $index = [array]::IndexOf($card.labels,$answer)
      if ($index -lt 0) { throw $resultError }
      if (Test-Cancel) { return $true }
      $card.actions[$index].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      if ($card.qa) {
        Start-Sleep -Milliseconds 350
        $v = Get-View $window
        $updated = Read-Card $v
        if (!$updated) { return $true }
        if ($v.response.Current.AutomationId -cne $prior -or $updated.key -cne $card.key -or $updated.selected.Count -ne 1 -or $updated.selected[0] -cne $answer -or
            $updated.send.Count -ne 1 -or !(Get-RequestChat $v $text $responseId)) { throw $resultError }
        if (Test-Cancel) { return $true }
        $updated.send[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        if ($card.question -and $follow) { $script:follow.choice = $answer -replace '^\d+\s+', '' }
      }
    } catch { Card-Notice }
  }
  return $true
}
`;
