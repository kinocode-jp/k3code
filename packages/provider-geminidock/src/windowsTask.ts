export const windowsFolderRules = String.raw`
function Get-FolderPath($name) {
  if ($name -notmatch '^(.+?)\s+((?:~|[A-Za-z]:)\\.+)$') { return }
  $leaf = $Matches[1]
  $path = $Matches[2].TrimEnd('\')
  if ($path.StartsWith('~\')) { $path = $env:USERPROFILE + $path.Substring(1) }
  if ([IO.Path]::GetFileName($path) -eq $leaf) { return $path }
}

function Test-ParentFolder($path, $cwd) {
  if (!$path -or !$cwd) { return $false }
  if ($path.Equals($cwd, [StringComparison]::OrdinalIgnoreCase)) { return $true }
  if (!$cwd.StartsWith($path + '\', [StringComparison]::OrdinalIgnoreCase)) { return $false }
  # 接続した親から別の場所へ抜けるジャンクションは使わない。
  while ($cwd -and !$path.Equals($cwd, [StringComparison]::OrdinalIgnoreCase)) {
    if ([IO.File]::GetAttributes($cwd) -band [IO.FileAttributes]::ReparsePoint) { return $false }
    $cwd = [IO.Path]::GetDirectoryName($cwd)
  }
  return [bool]$cwd
}
`;

// Gemini が公開している操作だけを使用し、新規フォルダーの追加や権限変更は行わない。
export const windowsTask = String.raw`
function Wait-View($window, $condition) {
  for ($try=0; $try -le 20; $try++) {
    if ($try) { Start-Sleep -Milliseconds 150 }
    $snapshot = Get-View $window
    if (& $condition $snapshot) { return $snapshot }
  }
  if (Test-Unrendered $snapshot) { throw $blankError }
  throw $setupError
}

# Gemini は裏にある間に自分で読み込み直すと、前面に出るまで会話の画面を描かず、上部バーだけが残る。
function Test-Unrendered($view) {
  if (!$view.document -or $view.edit.Count) { return $false }
  return $view.document.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value -match '^app://'
}

# 折りたたみ時はアイコンの親、展開時はリンク自身がナビゲーション項目。
function Get-NewChat($links) {
  if ($links.Count -ne 1) { return }
  $link = $links[0]
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $parent = $walker.GetParent($link)
  if ($parent.Current.ClassName -match '(?:^|\s)gem-nav-list-item-icon-button(?:\s|$)') {
    $parent = $walker.GetParent($parent)
  } elseif ($link.Current.ClassName -notmatch '(?:^|\s)gem-nav-list-item(?:\s|$)') { return }
  if ($parent.Current.ClassName -match '(?:^|\s)gds-sidenav-list(?:\s|$)') { return $link }
}

function Open-Task($window, $view) {
  if (!(Test-Switch $view $true)) { throw $setupError }
  if (!$view.cards.Count -and $lastResponse -and (Test-Conversation $view)) { return }
  # 新規送信前に見えていた会話 ID を返し、同じ文の古い会話を受信・停止の対象から除く。
  Get-ChatId $view.document
  foreach ($row in (Get-Items $window ([System.Windows.Automation.ControlType]::Hyperlink))) {
    if ($row.Current.ClassName -match '\bgem-nav-list-item\b') { Get-ChatId $row }
  }
  if (!$view.fresh) {
    if ($view.cards.Count) {
      $id = Get-ChatId $view.document
      $view = Get-View $window
      if (!(Test-Switch $view $true) -or (Get-ChatId $view.document) -cne $id) { throw $setupError }
    }
    $link = Get-NewChat $view.newChat
    if (!$link -or !$view.query) { throw $setupError }
    if (Test-Cancel) { return }
    $link.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    $view = Wait-View $window { param($v) $v.fresh -and !$v.query -and (Test-Blank $v) }
  }
  # 切り替えた直後は、入力欄だけが先に現れる。
  if (!$view.picker) {
    $view = Wait-View $window { param($v) $v.fresh -and ($v.picker -or $v.taskMode) -and (Test-Blank $v) }
  }
  if (!$view.picker) {
    $mode = $view.taskMode.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
    if ($mode.Current.ToggleState -eq 'Off') { $mode.Toggle() }
    $view = Wait-View $window { param($v) $v.fresh -and $v.picker -and (Test-Blank $v) }
  }
  $script:lastChat = $null
  $script:lastResponse = $null
}

function Get-Items($window, $type) {
  $window.FindAll([System.Windows.Automation.TreeScope]::Descendants,
    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $type))
}

function Test-Model($view) {
  return $model -eq 'default' -or ($view.model -and $view.model.Current.Name -match "\b$model\b")
}

function Select-Model($window) {
  if ($model -eq 'default') { return }
  $view = Get-View $window
  if (Test-Model $view) { return }
  if (!$view.model -or !(Test-Conversation $view) -or !(Test-Blank $view)) { throw $modelError }
  $menu = $view.model.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
  $menu.Expand()
  try {
    for ($i=0; $i -lt 10; $i++) {
      Start-Sleep -Milliseconds 150
      $rows = @(Get-Items $window ([System.Windows.Automation.ControlType]::RadioButton) |
        Where-Object { $_.Current.IsEnabled -and $_.Current.Name -match "\b$model\b" })
      if ($rows.Count -eq 1) {
        $rows[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        $null = Wait-View $window { param($v) Test-Model $v }
        return
      }
    }
    throw $modelError
  } catch {
    try { $menu.Collapse() } catch {}
    throw $modelError
  }
}

# 同名のフォルダーがあり得るためチップの名前だけでは送信しない。
function Confirm-Folder($window) {
  for ($pass=0; $pass -lt 2; $pass++) {
    $view = Get-View $window
    if (!(Test-Blank $view) -or !$view.picker -or !(Test-Conversation $view)) { throw $setupError }
    $menu = $view.picker.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
    $menu.Expand()
    $chosen = $null
    try {
      for ($i=0; $i -lt 12; $i++) {
        Start-Sleep -Milliseconds 180
        $best = $null
        $bestPath = ''
        foreach ($row in (Get-Items $window ([System.Windows.Automation.ControlType]::ListItem))) {
          if ($row.Current.ClassName -notmatch '^folder-menu-item\b') { continue }
          $path = Get-FolderPath $row.Current.Name
          if (!$path -or !(Test-ParentFolder $path $project)) { continue }
          $selected = $row.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected
          if ($selected -and $view.folder -and $view.folder.Current.Name -eq [IO.Path]::GetFileName($path)) { return $path }
          if ($path.Length -gt $bestPath.Length) { $best = $row; $bestPath = $path }
        }
        if ($best -and !$view.folder -and !$lastResponse -and !$pass) {
          $best.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
          $chosen = $bestPath
          break
        }
      }
      if (!$chosen) { throw $folderError }
    } finally {
      if (!$chosen) { $menu.Collapse() }
    }
    $null = Wait-View $window { param($v) $v.folder -and $v.folder.Current.Name -eq [IO.Path]::GetFileName($chosen) }
  }
  throw $folderError
}
`;
