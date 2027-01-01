import { windowsFolderRules } from "./windowsTask.ts";
import { windowsBridge } from "./windowsBridge.ts";

export function windowsHost(env: NodeJS.ProcessEnv, home: string) {
  const system = env.SystemRoot || env.SYSTEMROOT || "C:\\Windows";
  const local = env.LOCALAPPDATA || home + "\\AppData\\Local";
  return {
    command: system + "\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    app: local + "\\Google\\Gemini\\Gemini.exe",
    env: {
      SystemRoot: system,
      WINDIR: system,
      USERPROFILE: home,
      LOCALAPPDATA: local,
      PATH: system + "\\System32",
      TEMP: env.TEMP || local + "\\Temp",
      TMP: env.TMP || local + "\\Temp",
    },
  };
}

type WindowsHost = ReturnType<typeof windowsHost>;

const args = (source: string) => ["-NoLogo", "-NonInteractive", "-NoProfile", "-Command", source];

export function windowsProbe(host: WindowsHost) {
  return {
    command: host.command,
    args: args(automation + "\nWrite-Frame (Get-Setup)"),
  };
}

export function windowsSpawn(host: WindowsHost, cwd: string) {
  return {
    command: host.command,
    args: args(automation + windowsBridge),
    cwd: host.env.SystemRoot,
    env: { ...host.env, K3_GEMINI_PROJECT: cwd },
    shell: false as const,
  };
}

export const windowsSetup = String.raw`
function Test-Blank($view) {
  return !$view.settings -and $view.edit.Count -eq 1 -and $view.edit[0].Current.ClassName -match '\bql-blank\b' -and !$view.stop.Count
}

# 定期確認ではメニューを開かず、ユーザーが開いている一覧か添付フォルダーだけを返す。
function Get-SetupReport($view) {
  if ($view.signedOut) { return @{step='open'} }
  $report = @{step='folder'}
  if ($view.paths.Count -or $view.settings) {
    $report.folders = @($view.paths | Select-Object -Unique)
  } elseif ($view.folder) {
    $report.folders = @($view.folder.Current.Name)
  }
  if ((Test-Blank $view) -and ($view.folder -or $view.paths.Count)) { $report.step = 'ready' }
  return $report
}
`;

// 対象を公式アプリのウィンドウに限定し、前面ウィンドウやクリップボードを使わない。
const automation = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
function Write-Frame($value) {
  [Console]::WriteLine((ConvertTo-Json -InputObject $value -Depth 12 -Compress))
}

function Get-GeminiWindow {
  $dir = [IO.Path]::Combine($env:LOCALAPPDATA, 'Google', 'Gemini')
  $windows = @(Get-Process -Name Gemini -ErrorAction SilentlyContinue | Where-Object {
    $_.MainWindowHandle -ne 0 -and $_.Path -and
      ($_.Path -eq "$dir\Gemini.exe" -or
       ($_.Path -match '\\app-[0-9.]+\\Gemini\.exe$' -and [IO.Path]::GetDirectoryName([IO.Path]::GetDirectoryName($_.Path)) -eq $dir))
  })
  if ($windows.Count -eq 1) {
    return [System.Windows.Automation.AutomationElement]::FromHandle($windows[0].MainWindowHandle)
  }
}

function Get-View($window) {
  # 会話が長くなっても要素ごとに別プロセスと往復しない。
  $cache = [System.Windows.Automation.CacheRequest]::new()
  $cache.Add([System.Windows.Automation.AutomationElement]::AutomationIdProperty)
  $cache.Add([System.Windows.Automation.AutomationElement]::ClassNameProperty)
  $cache.Add([System.Windows.Automation.AutomationElement]::NameProperty)
  $cache.Add([System.Windows.Automation.AutomationElement]::ControlTypeProperty)
  $cache.Add([System.Windows.Automation.AutomationElement]::IsEnabledProperty)
  $cache.Push()
  try {
    $all = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  } finally { $cache.Pop() }
  $edit = @()
  $folder = $null
  $picker = $null
  $newChat = @()
  $taskMode = $null
  $model = $null
  $paths = @()
  $settings = $false
  $previousText = ''
  $document = $null
  $query = $null
  $response = $null
  $prior = $null
  $cancelPrompt = $false
  $confirm = $null
  $send = @()
  $stop = @()
  $signedOut = $false
  $fresh = $false
  foreach ($item in $all) {
    $c = $item.Cached
    if ($c.AutomationId -eq 'btn-sign-in' -or $c.ClassName -match 'oobe-welcome-dialog') { $signedOut = $true }
    if ($c.ClassName -match '\bzero-state-theme\b') { $fresh = $true }
    if ($c.AutomationId -eq 'RootWebArea' -and !$document) { $document = $item }
    if ($c.AutomationId -like 'user-query-content-*') {
      $query = $item
      $prior = $response
      $response = $null
    }
    if ($c.AutomationId -like 'model-response-message-content*') { $response = $item }
    if ($c.Name -match '^(回答の生成をキャンセルしますか？|Cancel response generation\?|要取消生成回答吗？)$') { $cancelPrompt = $true }
    if ($c.ControlType -eq [System.Windows.Automation.ControlType]::Edit -and $c.ClassName -match '\bql-editor\b' -and $c.IsEnabled) {
      $edit += $item
    }
    if ($c.IsEnabled -and $c.ControlType -eq [System.Windows.Automation.ControlType]::Hyperlink -and $c.Name -match '^(チャットを新規作成|新しいチャット|New chat|新建对话|新对话|发起新对话)$') { $newChat += $item }
    if ($c.ClassName -match '\btab-content active\b' -and $c.Name -match 'Task|タスク|任务') { $settings = $true }
    if ($c.ClassName -match '\bbtn-disconnect-folder\b' -and $previousText -match '^[A-Za-z]:\\') { $paths += $previousText }
    if ($c.ControlType -eq [System.Windows.Automation.ControlType]::Text) { $previousText = $c.Name }
    if ($c.ClassName -match '^folder-menu-item\b') {
      $path = Get-FolderPath $c.Name
      if ($path) { $paths += $path }
    }
    if ($c.ControlType -ne [System.Windows.Automation.ControlType]::Button) { continue }
    if ($c.ClassName -match '^folder-chip\b') { $picker = $item }
    if ($c.ClassName -match '\binput-area-switch\b') { $model = $item }
    if ($c.ClassName -match '\bgem-segmented-button-action\b' -and $c.Name -match '^(Task|タスク|任务)$') { $taskMode = $item }
    if ($c.ClassName -match '^folder-chip\b.*\bhas-selection\b') { $folder = $item }
    if (!$c.IsEnabled) { continue }
    if ($c.Name -match '^(Send( message| prompt)?|送信(する)?|プロンプトを送信|メッセージを送信|发送(消息|提示|提示词)?|傳送)$') { $send += $item }
    if ($c.Name -match '^(キャンセルする|Cancel response|取消生成)$') { $confirm = $item }
    if ($c.Name -match '^(Stop( generating| response)?|回答を停止|停止(する)?|回答の生成を停止|生成を停止|停止生成)$') { $stop += $item }
  }
  return @{
    edit=$edit; send=$send; stop=$stop; folder=$folder; signedOut=$signedOut; fresh=$fresh
    document=$document; query=$query; response=$response; prior=$prior
    cancelPrompt=$cancelPrompt; confirm=$confirm
    picker=$picker; taskMode=$taskMode; model=$model; newChat=$newChat; paths=$paths; settings=$settings
  }
}

${windowsFolderRules}
${windowsSetup}
function Get-Setup {
  $window = Get-GeminiWindow
  if (!$window) { return @{step='open'} }
  return Get-SetupReport (Get-View $window)
}
`;
