// 確認は会話と質問内容、選択肢がすべて同じときだけ、利用者の選んだ項目を実行する。
export const windowsCards = String.raw`
function Read-Card($v) {
  try { return Read-VisibleCard $v } catch { return @{key='unreadable'} }
}
function Read-PermissionBanner($card,$response) {
  $manual = @{key='manual:permission'}
  $scope = [System.Windows.Automation.TreeScope]::Children
  $any = [System.Windows.Automation.Condition]::TrueCondition
  $lines = @()
  $labels = @()
  $actions = @()
  $headers = $disclosures = 0
  foreach ($row in $card.FindAll($scope,$any)) {
    $c = $row.Current
    $name = $c.Name.Trim()
    if ($c.ControlType -eq [System.Windows.Automation.ControlType]::Text -and $name) {
      if ($c.ClassName -match '\bheader-text\b') { $headers++ }
      $lines += $name
    } elseif ($c.ControlType -eq [System.Windows.Automation.ControlType]::Button -and
              $c.ClassName -match '\bbody-row--disclosure\b' -and $name) {
      # 開閉ボタンは許可を求める操作の説明。選択肢には含めない。
      $disclosures++
      $lines += $name
    } elseif ($c.ControlType -eq [System.Windows.Automation.ControlType]::Group -and
              $c.ClassName -match '^(primary|secondary)-button gem-button\b') {
      $buttons = $row.FindAll($scope,$any)
      if ($buttons.Count -ne 1 -or $actions.Count -ge $permissionActions.Count) { return $manual }
      $button = $buttons[0].Current
      $pattern = $permissionActions[$actions.Count]
      if (!$button.IsEnabled -or $button.ControlType -ne [System.Windows.Automation.ControlType]::Button -or
          $button.ClassName -notmatch '^mdc-button\b' -or $button.Name.Trim() -notmatch "^(?:$pattern)$") { return $manual }
      $actions += $buttons[0]
      $labels += $button.Name.Trim()
    } elseif ($c.ControlType -ne [System.Windows.Automation.ControlType]::Hyperlink) { return $manual }
  }
  if ($headers -ne 1 -or $disclosures -ne 1 -or $actions.Count -ne 3) { return $manual }
  $message = $lines -join $nl
  $key = ConvertTo-Json @($response.Current.AutomationId,$card.GetRuntimeId(),$message,$labels) -Compress -Depth 4
  return @{key=$key;banner=$true;message=$message;labels=$labels;actions=$actions}
}
function Read-VisibleCard($v) {
  if (!$v.cards.Count) { return }
  if ($v.cards.Count -ne 1) { return @{key='ambiguous'} }
  $card = $v.cards[0]
  if ($card.Current.ClassName -match '(?:^|\s)gem-banner-container(?:\s|$)') {
    if (!$v.response -or ![System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($card).Equals($v.response)) {
      return @{key='untrusted'}
    }
    return Read-PermissionBanner $card $v.response
  }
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
      if ($card.banner) {
        $view = Get-View $window
        $card = Read-Card $view
        if (!$card.banner -or $card.key -cne $key) { throw $resultError }
      }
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
