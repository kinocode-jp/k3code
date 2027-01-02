// Windows 版の受け渡し。役割は relay.ts と同じ。
// 引用符と文字コードが崩れないよう、k3 は Gemini の PowerShell の中で直接読み込んで使う。
const client = String.raw`
$dir = '__FOLDER__'
$utf8 = [Text.UTF8Encoding]::new($false)
# Gemini は UTF-8 以外の出力をエラーにするため、日本語版 Windows の既定のままにしない。
[Console]::OutputEncoding = $utf8
$verb, $rest = $args
if ($verb -eq 'wait') { $id = $rest }
elseif ($verb -in 'sh','tool') {
  $id = [Guid]::NewGuid().ToString('N').Substring(0,12)
  $null = [IO.Directory]::CreateDirectory("$dir\$id.new")
  [IO.File]::WriteAllText("$dir\$id.new\cwd", (Get-Location -PSProvider FileSystem).ProviderPath, $utf8)
  if ($verb -eq 'tool') {
    $name, $rest = $rest
    [IO.File]::WriteAllText("$dir\$id.new\tool", $name, $utf8)
    if (!$rest) { $rest = '{}' }
  }
  [IO.File]::WriteAllText("$dir\$id.new\input", ($rest -join ' '), $utf8)
  [IO.Directory]::Move("$dir\$id.new", "$dir\$id.run")
} else { throw 'usage: k3 sh COMMAND | k3 tool NAME JSON | k3 wait ID' }
$run = "$dir\$id.run"
for ($i=0; ![IO.File]::Exists("$run\code"); $i++) {
  if (![IO.Directory]::Exists($run)) { throw 'K3 Code is no longer running this command.' }
  if ($i -ge 200) { throw ('Still running. Get the result with: & $k3 wait ' + $id) }
  Start-Sleep -Milliseconds 500
}
foreach ($name in 'out','err') {
  $file = [IO.FileStream]::new("$run\$name", 'Open', 'Read', 'ReadWrite,Delete')
  $text = [IO.StreamReader]::new($file, $utf8).ReadToEnd().TrimEnd()
  $file.Dispose()
  if ($text) { $text }
}
$global:LASTEXITCODE = [int][IO.File]::ReadAllText("$run\code")
if ($LASTEXITCODE) { "Exit code: $LASTEXITCODE" }
`;

const host = String.raw`
param($folder, $hostEnv, $session, $stop)
$ErrorActionPreference = 'Stop'
$utf8 = [Text.UTF8Encoding]::new($false)
$jobs = @{}
$deadline = $null
function Send-Relay($update) {
  [Console]::WriteLine((ConvertTo-Json -Compress -Depth 12 -InputObject @{jsonrpc='2.0';method='session/update';params=@{sessionId=$session;update=$update}}))
}
function Read-Shared($path) {
  # 裏で動き続けるプログラムが出力先を開いたままでも読む。
  $file = [IO.FileStream]::new($path, 'Open', 'Read', 'ReadWrite,Delete')
  try { return [IO.StreamReader]::new($file, $utf8).ReadToEnd() } finally { $file.Dispose() }
}
function Start-Run($run) {
  $job = @{call='k3-' + [Guid]::NewGuid().ToString('N')}
  $jobs[$run] = $job
  $text = [IO.File]::ReadAllText("$run\input")
  $title = $shown = $text
  $inner = '"%K3_SHELL%" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%K3_RUN%\input.ps1" < nul'
  if ([IO.File]::Exists("$run\tool")) {
    $job.tool = $title = [IO.File]::ReadAllText("$run\tool")
    # K3 Code はこの形のコマンドを道具の呼び出しとして表示する。
    $shown = "acp-mcp-call $title - <<'K3_JSON'" + [char]10 + $text + [char]10 + 'K3_JSON'
    $inner = '"%T3_ACP_MCP_CALL%" ' + $title + ' - < "%K3_RUN%\input"'
  }
  Send-Relay @{sessionUpdate='tool_call';toolCallId=$job.call;title=$title;kind='execute';status='in_progress';rawInput=@{command=$shown}}
  if ($job.tool -and $job.tool -notmatch '^[\w.-]+$') { throw 'Unknown K3 Code tool.' }
  [IO.File]::WriteAllText("$run\input.ps1", ('[Console]::OutputEncoding = $OutputEncoding = [Text.UTF8Encoding]::new($false)',$text,
    '$k3ok = $?; if ($LASTEXITCODE) { exit $LASTEXITCODE }; if (!$k3ok) { exit 1 }' -join [Environment]::NewLine), [Text.UTF8Encoding]::new($true))
  $start = [Diagnostics.ProcessStartInfo]::new("$env:SystemRoot\System32\cmd.exe", '/d /s /c "' + $inner + ' > "%K3_RUN%\out" 2> "%K3_RUN%\err""')
  $start.UseShellExecute = $false
  $start.CreateNoWindow = $true
  $start.WorkingDirectory = [IO.File]::ReadAllText("$run\cwd")
  $start.EnvironmentVariables.Clear()
  foreach ($item in $hostEnv.PSObject.Properties) { $start.EnvironmentVariables[$item.Name] = [string]$item.Value }
  $start.EnvironmentVariables['K3_RUN'] = $run
  $start.EnvironmentVariables['K3_SHELL'] = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
  $job.process = [Diagnostics.Process]::Start($start)
}
function Save-Images($run) {
  try {
    $result = ConvertFrom-Json -InputObject (Read-Shared "$run\out")
    $images = @($result.content | Where-Object { $_.type -eq 'image' -and $_.data })
  } catch { return }
  if (!$images.Count) { return }
  $result.content = @(foreach ($part in $result.content) {
    if ($part -notin $images) { $part; continue }
    $path = "$folder\" + [Guid]::NewGuid().ToString('N').Substring(0,12) + '.' + ([string]$part.mimeType -split '/')[-1]
    [IO.File]::WriteAllBytes($path, [Convert]::FromBase64String($part.data))
    @{type='text';text="Image saved to $path"}
  })
  [IO.File]::WriteAllText("$run\out", (ConvertTo-Json -InputObject $result -Compress -Depth 64), $utf8)
}
function Complete-Run($run, $code, $problem) {
  $job = $jobs[$run]
  $job.done = $true
  if ($problem) { [IO.File]::WriteAllText("$run\out", ''); [IO.File]::WriteAllText("$run\err", "K3 Code could not run this: $problem") }
  elseif ($job.tool) { Save-Images $run }
  $output = (Read-Shared "$run\out") + (Read-Shared "$run\err")
  if ($output.Length -gt 60000) { $output = $output.Substring($output.Length - 60000) }
  Send-Relay @{sessionUpdate='tool_call_update';toolCallId=$job.call;status=$(if ($code) { 'failed' } else { 'completed' });content=@(@{type='content';content=@{type='text';text=$output}})}
  [IO.File]::WriteAllText("$run\code.new", [string]$code)
  [IO.File]::Move("$run\code.new", "$run\code")
}
while ($true) {
  if (!$stop.value) {
    foreach ($run in [IO.Directory]::GetDirectories($folder, '*.run')) {
      if ($jobs.ContainsKey($run)) { continue }
      try { Start-Run $run } catch { Complete-Run $run 1 $_.Exception.Message }
    }
  }
  foreach ($run in @($jobs.Keys)) {
    $job = $jobs[$run]
    if ($job.done -or !$job.process.HasExited) { continue }
    try { Complete-Run $run $job.process.ExitCode } catch { Complete-Run $run 1 $_.Exception.Message }
  }
  $running = @($jobs.Values | Where-Object { !$_.done })
  if ($stop.value) {
    if (!$running.Count) { break }
    if (!$deadline) { $deadline = [DateTime]::UtcNow.AddSeconds($(if ($stop.value -eq 'cancel') { 0 } else { 30 })) }
    elseif ([DateTime]::UtcNow -gt $deadline.AddSeconds(5)) { break }
    if ([DateTime]::UtcNow -ge $deadline) {
      foreach ($job in $running) { try { $null = & "$env:SystemRoot\System32\taskkill.exe" /t /f /pid $job.process.Id 2>&1 } catch {} }
    }
  }
  Start-Sleep -Milliseconds 400
}
# 画像は返答から参照されるので残す。
[IO.File]::Delete("$folder\k3.ps1")
# 終了直後は出力ファイルがまだ開いていることがある。
for ($i=0; $i -lt 10; $i++) {
  $left = [IO.Directory]::GetDirectories($folder)
  if (!$left.Count) { break }
  if ($i) { Start-Sleep -Milliseconds 200 }
  foreach ($dir in $left) { try { [IO.Directory]::Delete($dir, $true) } catch {} }
}
try { [IO.Directory]::Delete($folder) } catch {}
`;

const literal = (source: string) => `@'\n${source}\n'@`;

export const windowsRelay = String.raw`
$relayClient = ${literal(client)}
$relayHost = ${literal(host)}
function Open-Relay {
  if (!$hostEnv) { return '' }
  $tasks = "$project\.gemini-task"
  $folder = "$tasks\k3-" + [Guid]::NewGuid().ToString('N').Substring(0,12)
  $null = [IO.Directory]::CreateDirectory($folder)
  if (![IO.File]::Exists("$tasks\.gitignore")) { [IO.File]::WriteAllText("$tasks\.gitignore", '*' + [char]10) }
  $script = "$folder\k3.ps1"
  [IO.File]::WriteAllText($script, $relayClient.Replace('__FOLDER__', $folder.Replace("'", "''")), $utf8)
  $stop = [hashtable]::Synchronized(@{value=$null})
  $shell = [PowerShell]::Create().AddScript($relayHost).AddArgument($folder).AddArgument($hostEnv).AddArgument($session).AddArgument($stop)
  $script:relay = @{stop=$stop;shell=$shell;handle=$shell.BeginInvoke()}
  $k3 = '$k3 = [scriptblock]::Create([IO.File]::ReadAllText(''' + $script.Replace("'", "''") + ''')); & $k3'
  $tools = if ($hostEnv.T3_ACP_MCP_CALL) { @"

- $k3 tool NAME '{"key": "value"}' calls a K3 Code tool. The instructions below name these tools (also called T3 tools), such as delegate_task, html_render, schedule_task, t3_thread_read and preview_open. They are not in your own tool list, so always call them this way. Get a tool's parameters with: $k3 tool tool_search '{"query": "html_render"}'
"@ }
  return @"
K3 Code note: your commands may run in the Gemini app's sandbox on this PC. K3 Code can run commands outside it, with the user's normal access and sign-ins. In PowerShell on this PC:
- $k3 sh 'git push origin main' runs any PowerShell command in your current directory.$tools
Output and the exit code come back as usual. Images are saved as files and their paths are printed.
Use this whenever the sandbox blocks what the request needs: git push, gh, local servers, simulators, or files outside the connected folders, such as attachments (copy those into this project's .gemini-task folder to open them). Run everything else normally, and never on a remote computer. Paths from earlier notes no longer work.


"@
}
function Close-Relay {
  if (!$relay) { return }
  $relay.stop.value = if ($cancelled) { 'cancel' } else { 'end' }
  try { $null = $relay.shell.EndInvoke($relay.handle) } catch {}
  $relay.shell.Dispose()
  $script:relay = $null
}
`;
