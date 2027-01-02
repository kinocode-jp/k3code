import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Layer from "effect/Layer";
import { it, expect } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { spawnAndCollect } from "@t3tools/provider-core/server/snapshotProbe";
import { parseElicitationForm } from "@t3tools/provider-acp/server/elicitationForm";
import * as Runtime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import { prepareRuntime } from "./runtime.ts";
import { setupReport } from "./setup.ts";
import { bridge } from "./bridge.ts";
import { hostRelay } from "./relay.ts";
import { geminiDockPromptFailure } from "./failure.ts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { windowsHost, windowsSetup, windowsSpawn } from "./windows.ts";
import { windowsFolderRules, windowsTask } from "./windowsTask.ts";
import { windowsCards } from "./windowsCards.ts";
import { windowsChats } from "./windowsChats.ts";
import { windowsText, windowsTurn } from "./windowsBridge.ts";
import { windowsRelay } from "./windowsRelay.ts";
import { GeminiDockDriver } from "./server.ts";

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

it("requires opt-in", () => expect(GeminiDockDriver.defaultConfig().enabled).toBe(false));

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("GeminiDock ACP", (it) => {
  it.effect("matches a label-only Windows prompt without accepting a partial or stale label", () =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) !== "win32") return;
      const host = windowsHost(yield* HostProcess.Environment, yield* HostProcess.HomeDirectory);
      const script = String.raw`
${windowsText}
$lf = [string][char]10
$cr = [string][char]13
$answer = Convert-TaskText ("one" + $cr + $lf + "two" + $cr + "three")
$label = @{Current=@{ClassName='cdk-visually-hidden screen-reader-user-query-label'; Name='あなたが送信したメッセージ 接続確認OK とだけ返してください'}}
$body = @{Current=@{ClassName=''; Name='別の依頼'}}
$url = @{Current=@{ClassName='';Name='https://example.org/1';ControlType=@{ProgrammaticName='ControlType.Hyperlink'}}}
$spoken = @{Current=@{ClassName='screen-reader-user-query-label';Name='あなたが送信したメッセージ https://example.org/1 を確認'}}
if (!(Test-QueryText @($spoken,$url) 'https://example.org/1 を確認')) { throw 'label beside link' }
if (Test-QueryText @($spoken,$url) 'https://example.org/1') { throw 'partial link prompt' }
$spoken.Current.Name = 'あなたが送信したメッセージ https://exam…'
if (!(Test-QueryText @($spoken,$url) 'https://example.org/1')) { throw 'truncated link label' }
$chat = 'app/12345678'
$follow = @{prior='card1';question='好きな色はどちらですか？';choice='青'}
$summary = @{Current=@{ClassName='screen-reader-user-query-label';Name='あなたが送信したメッセージ 1 件の質問に回答しました 好きな色はどちらですか？ 青'}}
$view = @{response=@{Current=@{AutomationId='card1'}}}
for ($i=0; $i -lt 2; $i++) {
  if (Get-ResponseId $view) { throw 'stale question response' }
}
if (Test-QuestionReply @($summary) 'other') { throw 'wrong turn' }
$summary.Current.Name = $summary.Current.Name.Replace('青','緑')
if (Test-QuestionReply @($summary) 'card1') { throw 'wrong answer' }
$summary.Current.Name = $summary.Current.Name.Replace('緑','青')
$view.response.Current.AutomationId = 'response2'
if (Get-ResponseId $view) { throw 'unmatched answer' }
if (!(Test-QuestionReply @($summary) 'card1')) { throw 'missing selection' }
if ((Get-ResponseId $view) -cne 'response2') { throw 'missing final response' }
$answered = $null
$full = @{Current=@{ClassName='';Name='1 件の質問に回答しました 好きな色はどちらですか？'}}
$option = @{Current=@{ClassName='';Name='緑'}}
if (Test-QuestionReply @($summary,$full,$option) 'card1') { throw 'conflicting body' }
$summary.Current.Name = 'あなたが送信したメッセージ 1 件の質問に回答しました 好きな…'
$option.Current.Name = '青'
for ($i=0; $i -lt 2; $i++) {
  if (!(Test-QuestionReply @($summary,$full,$option) 'card1')) { throw 'truncated label' }
}
@(
  $answer -ceq ("one" + $lf + "two" + $lf + "three")
  Test-QueryText @($label) '接続確認OK とだけ返してください'
  Test-QueryText @($label) 'とだけ返してください'
  Test-QueryText @($label) '接続確認OK'
  Test-QueryText @($label,$body) '接続確認OK とだけ返してください'
  Test-QueryText @($label,$body) '別の依頼'
  Test-QueryText @($label) ('接続確認OK' + [char]10 + 'とだけ返してください')
) | ConvertTo-Json -Compress
`;
      const report = yield* spawnAndCollect(
        host.command,
        ChildProcess.make(host.command, ["-NoProfile", "-NonInteractive", "-Command", script]),
      );
      expect(report.code).toBe(0);
      expect(report.stdout.trim()).toBe("[true,true,false,false,false,true,true]");
    }),
  );
  it.effect("matches Windows folder menu paths by ancestry, not by name or prefix", () =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) !== "win32") return;
      const host = windowsHost(yield* HostProcess.Environment, yield* HostProcess.HomeDirectory);
      const script = String.raw`
${windowsFolderRules}
${windowsSetup}
${windowsTask}
$view = @{settings=$true; edit=@(@{Current=@{ClassName='ql-blank'}}); stop=@(); paths=@('C:\Work\My project')}
$report = Get-SetupReport $view
$view.settings = $false
$folder = Get-FolderPath 'My project ~\My project'
@(
  [bool](Get-NewChat @('navigation','answer'))
  ($report.step -eq 'folder' -and $report.folders[0] -eq 'C:\Work\My project')
  (Get-SetupReport $view).step -eq 'ready'
  Test-ParentFolder $folder ($env:USERPROFILE + '\My project')
  Test-ParentFolder $folder ($env:USERPROFILE + '\My project-copy')
  Test-ParentFolder $folder 'D:\Other\My project'
  Test-ParentFolder $env:SystemRoot ($env:SystemRoot + '\System32')
  [bool](Get-FolderPath 'My project C:\Other')
  [bool](Get-FolderPath 'My project C:\Work\My project')
) | ConvertTo-Json -Compress
`;
      const report = yield* spawnAndCollect(
        host.command,
        ChildProcess.make(host.command, ["-NoProfile", "-NonInteractive", "-Command", script]),
      );
      expect(report.code).toBe(0);
      expect(report.stdout.trim()).toBe("[false,true,true,true,false,false,true,false,true]");
    }),
  );
  it.effect("Windows の応答内の権限確認を本文と区別し、選んだ操作だけを一度返す", () =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) !== "win32") return;
      const host = windowsHost(yield* HostProcess.Environment, yield* HostProcess.HomeDirectory);
      const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
${windowsSetup}
${windowsChats}
${windowsCards}
$nl = [char]10
$runtimeId = 123
function Node($type,$class,$label,$children=@()) {
  $n = [pscustomobject]@{Current=@{ControlType=[System.Windows.Automation.ControlType]::$type;ClassName=$class;Name=$label;IsEnabled=$true};children=$children}
  $n | Add-Member ScriptMethod FindAll { return ,$this.children }
  $n | Add-Member ScriptMethod GetRuntimeId { $script:runtimeId }
  $n | Add-Member ScriptMethod GetCurrentPattern { return $this }
  $n | Add-Member ScriptMethod Invoke { $script:clicked += $this.Current.Name }
  $n
}
$title = Node Button 'body-row body-row--disclosure' 'Let Gemini use Read a K3 thread?'
$buttons = foreach ($name in @("Don't allow",'Allow once','Always allow')) {
  $style = if ($name -eq 'Always allow') { 'primary' } else { 'secondary' }
  Node Group "$style-button gem-button" '' @((Node Button 'mdc-button' $name))
}
$plain = Node Text '' 'Allow once'
$banner = Node Group 'gem-banner-container ng-star-inserted' '' @($plain)
$response = Node Group 'markdown' '' @($plain,$banner)
$response.Current.AutomationId = 'response-1'
if (Get-PermissionBanners $response) { throw 'text treated as approval' }
$banner.children = @((Node Text 'header-text' 'K3'),$title,(Node Hyperlink '' 'Review permissions')) + $buttons
$v = @{response=$response;cards=@(Get-PermissionBanners $response)}
if ($v.cards.Count -ne 1) { throw 'missing banner' }
function Get-View { return $script:v }
function Get-RequestChat { return 'app/abcdefgh' }
function Test-Cancel { return $false }
function Send-Update { $script:notices++ }
function Write-Frame($frame) { if ($frame.method -eq 'elicitation/create') { $script:forms += $frame.params } }
function Read-Card($view) { Read-PermissionBanner $view.cards[0] $view.response }
$forms = $clicked = @()
if (!(Sync-Card $v) -or !(Sync-Card $v) -or $forms.Count -ne 1) { throw 'not waiting' }
$reply = @{result=@{action='accept';content=@{answer='Always allow'}}}
$response.Current.AutomationId = 'response-2'
$null = Sync-Card $v
if ($forms.Count -ne 2 -or $clicked.Count) { throw 'reused approval' }
# B から A に戻ると同じ承認でも表示要素が再作成される。再提示中に B が画面を奪ってはいけない。
$v.document = 'app/abcdefgh'
$v.query = @{}
$original = $v
$v = @{document='app/ijklmnop';edit=@(@{Current=@{ClassName='ql-blank'}})}
function Wait-View { return $script:v }
function Get-Items { return $nav }
$nav = Node Hyperlink 'gem-nav-list-item' 'A'
$nav | Add-Member ScriptMethod Invoke { $script:v = $script:original; $script:runtimeId++ } -Force
function Get-ChatId($doc) { if ($doc -eq $nav) { return 'app/abcdefgh' }; return $doc }
$reply = @{result=@{action='accept';content=@{answer='Always allow'}}}
$back = Select-Chat $null 'app/abcdefgh'
if (!$back.switched -or !(Sync-Card $back) -or $forms.Count -ne 3 -or $clicked.Count) { throw 'recreated approval' }
function Poll-Other { $asking = $null; Select-Chat $null 'app/ijklmnop' }
if (!(Poll-Other).blocked) { throw 'approval displaced before choice' }
$reply = @{result=@{action='accept';content=@{answer='Allow once'}}}
$null = Sync-Card $v
$null = Sync-Card $v
if ($clicked.Count -ne 1 -or $clicked[0] -cne 'Allow once') { throw 'wrong action' }
$buttons[1].children[0].Current.IsEnabled = $false
if (!(Sync-Card $v) -or $asking -or $notices -ne 1) { throw 'disabled action' }
$forms[0] | ConvertTo-Json -Depth 8 -Compress
`;
      const report = yield* spawnAndCollect(
        host.command,
        ChildProcess.make(host.command, ["-NoProfile", "-NonInteractive", "-Command", script]),
      );
      expect(report.code, report.stderr).toBe(0);
      const form = JSON.parse(report.stdout);
      expect(form.message).toBe("K3\nLet Gemini use Read a K3 thread?");
      expect(
        parseElicitationForm(form.requestedSchema, "")?.questions[0]?.options.map((o) => o.label),
      ).toEqual(["Don't allow", "Allow once", "Always allow"]);
    }),
  );
  it.effect(
    "routes Windows approvals only to the unchanged card and releases the UI between turns",
    () =>
      Effect.gen(function* () {
        if ((yield* HostProcess.Platform) !== "win32") return;
        const host = windowsHost(yield* HostProcess.Environment, yield* HostProcess.HomeDirectory);
        const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
${windowsSetup}
${windowsTask}
${windowsChats}
${windowsCards}
${windowsText}
function Write-Frame($frame) { $script:events += $frame.method }
function Send-Update($update) { $script:events += $update.sessionUpdate }
function Test-Cancel { return $cancelled }
function Get-View {
  if ($late -and !--$script:late) { $script:v.picker = $true }
  return $v
}
if ((Read-Card @{cards=@(@{})}).key -ne 'unreadable') { throw 'detached card' }
function Read-Card { return $script:prompt }
$events = @()
$doc = New-Object PSObject
$doc | Add-Member ScriptMethod GetCurrentPattern { @{Current=@{Value=$script:url}} }
$url = 'https://gemini.google.com/app/abcdefgh?pli=1'
$v = @{document=$doc;stop=@(1);edit=@()}
$lastResponse = 'response-0'
$v.response = @{Current=@{AutomationId=$lastResponse}}
$lastChat = 'app/other1234'
if (Test-Conversation $v) { throw 'same response ID in another chat' }
$lastChat = 'app/abcdefgh'
if (!(Test-Conversation $v)) { throw 'same chat' }
$v.response = $null
$lock = [Threading.Mutex]::new($false)
Enter-UI
$unowned = Test-Switch $v
$lease = [Threading.EventWaitHandle]::new($true,'ManualReset',"Local\K3Gemini/$(Get-ChatId $doc)")
Exit-UI
$owned = Test-Switch $v
$v.draft = $true
$draft = Test-Switch $v
for ($i=0; $i -lt 15; $i++) {
  if (!(Select-Chat $null 'app/other1234').blocked) { throw 'draft' }
}
$v.draft = $false
if ((Select-Chat $null 'app/abcdefgh').document -ne $doc) { throw 'resume' }
$pending = New-Object PSObject
$pending | Add-Member ScriptMethod Wait {
  if ($script:held) { throw 'lock held during question' }
  $script:waited = $true
  $script:v.cards = @()
}
$v.cards = @(1)
$v.query = @{}
$prompt = @{qa=$true;labels=@('青','緑')}
if (!(Wait-Dispatch $null) -or !$waited -or !$held) { throw 'dispatch' }
$v.cards = @(1)
$v.stop = @()
$prompt = @{banner=$true;labels=@('拒否','今回のみ許可','常に許可')}
$waited = $false
$asking = 'confirm-first'
$v.cards = @()
$v.stop = @(1)
if (!(Select-Chat $null 'app/other1234').blocked) { throw 'background approval stole focus' }
$asking = $null
$v.stop = @()
$v.cards = @(1)
$v.draft = $true
if (Test-Switch $v $true) { throw 'draft on approval' }
$v.draft = $false
$ready = Wait-Dispatch $null
if ($waited -or !$ready.cards.Count -or !$held) { throw 'approval blocked dispatch' }
$lease.Dispose()
if (!(Test-Switch $v $true)) { throw 'unmanaged approval' }
if (!(Select-Chat $null 'app/other1234').blocked) { throw 'left unmanaged approval' }
function Get-Items {}
function Get-NewChat { return $linkButton }
$linkButton = New-Object PSObject
$linkButton | Add-Member ScriptMethod GetCurrentPattern { return $this }
$linkButton | Add-Member ScriptMethod Invoke {
  $script:opened++
  $script:v = @{fresh=$true;edit=@(@{Current=@{ClassName='ql-blank'}})}
  $script:late = 3
}
$v.response = @{Current=@{AutomationId=$lastResponse}}
$parked = @(Open-Task $null $ready)
if ($opened -ne 1 -or $parked -cnotcontains 'app/abcdefgh' -or !$v.fresh -or $lastResponse -or $lastChat) { throw 'approval reused' }
$setupError = 'setup'
$blankError = 'blank'
$chatUrl = $url
foreach ($case in @(@('app://bundle/src/top_bar/top_bar.html','blank'),@('https://gemini.google.com/app','setup'))) {
  $url = $case[0]
  $v = @{document=$doc;edit=@();stop=@();cards=@()}
  $problem = & { function Start-Sleep {}; try { Wait-Dispatch $null } catch { $_.Exception.Message } }
  if ($problem -cne $case[1]) { throw "wrong guidance: $problem" }
}
$url = $chatUrl
$v = $ready
$v.cards = @()
$v.query = $null
$v.response = $null
Exit-UI
$lock.Dispose()
$lastResponse = $null
$lastChat = $null
$text = '動作確認'
$v.query = New-Object PSObject
$v.query | Add-Member ScriptMethod FindAll { @{Current=@{Name='動作確認'}} }
$url = 'https://gemini.google.com/app'
if (Get-RequestChat $v $text $null) { throw 'chat not assigned' }
$url = 'https://gemini.google.com/app/abcdefgh'
$known = @('app/abcdefgh')
if (Get-RequestChat $v $text $null) { throw 'existing chat before dispatch' }
$known = @()
$chat = Get-RequestChat $v $text $null
if ($chat -cne 'app/abcdefgh') { throw 'chat not found' }
$linked = New-Object PSObject
$linked | Add-Member ScriptMethod FindAll {
  $types = @($args[1].GetConditions() | ForEach-Object { $_.Value })
  foreach ($part in @(@('Text','[PR #133]('),@('Hyperlink','https://example.org/pull/133'),@('Text',') を確認'))) {
    if ($types -contains [System.Windows.Automation.ControlType]::($part[0]).Id) { @{Current=@{Name=$part[1]}} }
  }
}
$plain = $v.query
$v.query = $linked
if (!(Get-RequestChat $v '[PR #133](https://example.org/pull/133) を確認' $null)) { throw 'linked prompt lost' }
if (Get-RequestChat $v '[PR #133](https://example.org/pull/134) を確認' $null) { throw 'another link matched' }
$v.query = $plain
$url = 'https://gemini.google.com/app/other1234'
if (Get-RequestChat $v $text $null) { throw 'identical prompt in another chat' }
$url = 'https://gemini.google.com/app/abcdefgh'
$buttons = foreach ($name in @('Allow','Deny')) {
  $b = New-Object PSObject -Property @{label=$name}
  $b | Add-Member ScriptMethod GetCurrentPattern { return $this }
  $b | Add-Member ScriptMethod Invoke { $script:clicked += $this.label }
  $b
}
$clicked = @()
$prompt = @{key='first';labels=@('Allow','Deny');actions=@($buttons);message='A'}
$null = Sync-Card $v
$old = $asking
$reply = @{result=@{action='accept';content=@{answer='Allow'}}}
$prompt.key = 'second'
$null = Sync-Card $v
if (!$asking -or $asking -eq $old -or $clicked.Count) { throw 'stale' }
$reply = @{result=@{action='accept';content=@{answer='Deny'}}}
$null = Sync-Card $v
$null = Sync-Card $v
$prompt.key = 'third'
$null = Sync-Card $v
$cancelled = $true
$reply = @{result=@{action='accept';content=@{answer='Allow'}}}
$null = Sync-Card $v
$prompt = @{key='manual';question='色は？'}
$null = Sync-Card $v
$v.response = @{Current=@{AutomationId='response-4'}}
$null = Sync-Card $v
if ($follow.prior -cne 'response-4' -or $follow.question -cne '色は？' -or $asking) { throw 'manual follow' }
$cancelled = $false
$v.response = $null
$prompt = @{key='delayed';qa=$true;question='色は？';labels=@('青','緑');actions=@($buttons)}
if (!(Sync-Card $v) -or (Sync-Card $v) -or $asking) { throw 'untracked question' }
$v.response = @{Current=@{AutomationId='response-5'}}
$null = Sync-Card $v
if (!$asking -or $follow.prior -cne 'response-5') { throw 'delayed response' }
$old = $asking
$reply = @{result=@{action='accept';content=@{answer='青'}}}
$v.response.Current.AutomationId = 'response-6'
$null = Sync-Card $v
if (!$asking -or $asking -eq $old -or $clicked.Count -ne 1) { throw 'stale question' }
$url = 'https://example.org/app/abcdefgh'
@($unowned,$owned,$draft,$held,[bool](Get-ChatId $doc),($clicked -join ','),($events -join ',')) | ConvertTo-Json -Compress
`;
        const report = yield* spawnAndCollect(
          host.command,
          ChildProcess.make(host.command, ["-NoProfile", "-NonInteractive", "-Command", script]),
        );
        expect(report.code, report.stderr).toBe(0);
        expect(report.stdout.trim()).toBe(
          '[false,true,false,false,false,"Deny","elicitation/create,_geminidock/confirmation_withdrawn,elicitation/create,elicitation/create,notice,elicitation/create,_geminidock/confirmation_withdrawn,elicitation/create"]',
        );
      }),
  );
  it.effect(
    "waits through stale Windows views without duplicating or sending a cancelled prompt",
    () =>
      Effect.gen(function* () {
        if ((yield* HostProcess.Platform) !== "win32") return;
        const host = windowsHost(yield* HostProcess.Environment, yield* HostProcess.HomeDirectory);
        const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
${windowsSetup}
${windowsTask}
${windowsChats}
${windowsText}
${windowsTurn}
$project = 'C:\Work'
$model = 'default'
$lock = [Threading.Mutex]::new($false)
$field = @{Current=@{ClassName='ql-blank'; Value=''}}
$field | Add-Member ScriptMethod GetCurrentPattern { return $this }
$field | Add-Member ScriptMethod SetValue {
  if ($args[0]) { $script:writes++ } else { $this.Current.ClassName = 'ql-blank' }
  $this.Current.Value = $args[0]
}
$button = New-Object PSObject
$button | Add-Member ScriptMethod GetCurrentPattern { $script:cancelled = $abort; return $this }
$button | Add-Member ScriptMethod Invoke { $script:sends++ }
$doc = New-Object PSObject
$doc | Add-Member ScriptMethod GetCurrentPattern { @{Current=@{Value=$script:url}} }
$old = @{Current=@{ClassName='gem-nav-list-item'}}
$old | Add-Member ScriptMethod GetCurrentPattern { @{Current=@{Value='https://gemini.google.com/app/old12345'}} }
$query = New-Object PSObject
$query | Add-Member ScriptMethod FindAll { @{Current=@{Name='one'}} }
$v = @{document=$doc; fresh=$true; picker=$true; edit=@($field); folder=@{Current=@{Name='Work'}}; send=@($button)}
$pending = New-Object PSObject
$pending | Add-Member ScriptMethod Wait {
  if (++$script:ticks -gt 50) { throw 'stuck' }
  if ($script:ticks -eq 16) { $script:field.Current.ClassName = 'ql-editor' }
  if ($script:ticks -eq 32) {
    $script:v.fresh = $false
    $script:v.query = $script:query
    $script:url = 'https://gemini.google.com/app/old12345'
    $script:v.stop = @($script:button)
    if ($script:stopOld) { $script:cancelled = $true }
  }
  if ($script:ticks -eq 33) { $script:url = 'https://gemini.google.com/app/new12345' }
}
function Open-Gemini { return 1 }
function Get-Items { return $old }
function Get-View { return $v }
function Wait-View { return $v }
function Confirm-Folder { return $project }
function Sync-Card { $script:observed = $chat; $script:cancelled = $true; $script:v.stop = @(); return $true }
function Send-Update {}
$request = @{prompt=@(@{type='text';text='one'})}
$writes = $sends = 0
foreach ($mode in @('cancel','stopOld','receive')) {
  $abort = $mode -eq 'cancel'
  $stopOld = $mode -eq 'stopOld'
  $url = 'https://gemini.google.com/app'
  $v.fresh = $true
  $v.query = $null
  $v.stop = @()
  $cancelled = $false
  $ticks = 0
  try {
    $result = Start-Task $request
    if ($result.stopReason -ne 'cancelled' -or ($abort -and ($sends -or $field.Current.Value))) { throw 'cancel' }
    if ($stopOld) { $field.SetValue('') }
  } finally {
    Exit-UI
    if ($lease) { $lease.Dispose() }
  }
}
@($writes,$sends,$observed) | ConvertTo-Json -Compress
`;
        const report = yield* spawnAndCollect(
          host.command,
          ChildProcess.make(host.command, ["-NoProfile", "-NonInteractive", "-Command", script]),
        );
        expect(report.code, report.stderr).toBe(0);
        expect(report.stdout.trim()).toBe('[3,2,"app/new12345"]');
      }),
  );
  it.effect("Windows で改行前に応答を届け、書き直しと確定を同じメッセージに反映する", () =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) !== "win32") return;
      const host = windowsHost(yield* HostProcess.Environment, yield* HostProcess.HomeDirectory);
      const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
${windowsSetup}
${windowsText}
${windowsTurn}
$project = 'C:\Work'
$pending = New-Object PSObject
$ticks = 0
$events = @()
$pending | Add-Member ScriptMethod Wait {
  if (++$script:ticks -gt 8) { throw 'stuck' }
  if ($script:ticks -eq 2 -and ($args[0] -gt 500 -or $script:events.Count -ne 1)) { throw 'first chunk delayed' }
}
function Enter-UI { $script:held = $true }
function Exit-UI { $script:held = $false }
function Open-Gemini { 1 }
function Wait-Dispatch { @{} }
function Open-Task {}
function Confirm-Folder { $project }
function Select-Model {}
function Invoke-Task { $true }
function Get-RequestChat { 'app/k3-latency-test' }
function Sync-Card { $false }
function Send-Update($update) { $script:events += $update }
$doc = New-Object PSObject
$doc | Add-Member ScriptMethod GetCurrentPattern { $this }
$doc | Add-Member ScriptMethod RangeFromChild { $this }
$doc | Add-Member ScriptMethod GetText { @('ab','abc','abc','abX','abX','abX','abX')[$script:ticks-1] }
function Select-Chat {
  if ($ticks -eq 5) { return @{blocked=$true} }
  $view = @{document=$doc;response=@{Current=@{AutomationId='r'}};stop=@()}
  if ($ticks -le 2) { $view.stop = @(1) }
  return $view
}
try {
  $result = Start-Task @{prompt=@(@{type='text';text='question'})}
  if ($result.stopReason -ne 'end_turn' -or $ticks -ne 7) { throw 'premature completion' }
  if (!$events[0].messageId -or @($events.messageId | Select-Object -Unique).Count -ne 1) { throw 'message id' }
  $events | ConvertTo-Json -Depth 5 -Compress
  $long = ('X' * 65535) + [char]::ConvertFromUtf32(0x1f308) + 'tail'
  foreach ($old in @('', 'old')) {
    $events = @()
    Send-Answer $long $old 'same'
    $first = if ($old) { 'agent_message' } else { 'agent_message_chunk' }
    if ($events.Count -ne 2 -or $events[0].sessionUpdate -ne $first -or
        $events[1].sessionUpdate -ne 'agent_message_chunk' -or $events[0].messageId -ne 'same' -or
        $events[1].messageId -ne 'same') { throw 'long update' }
    $head = @($events[0].content)[0].text
    if ($head.Length -ne 65535 -or ($head + $events[1].content.text) -cne $long) { throw 'split' }
  }
} finally {
  if ($lease) { $lease.Dispose() }
}
`;
      const report = yield* spawnAndCollect(
        host.command,
        ChildProcess.make(host.command, ["-NoProfile", "-NonInteractive", "-Command", script]),
      );
      expect(report.code, report.stderr).toBe(0);
      const block = (text: string) => ({ type: "text", text });
      expect(JSON.parse(report.stdout)).toMatchObject([
        { sessionUpdate: "agent_message_chunk", content: block("ab") },
        { sessionUpdate: "agent_message_chunk", content: block("c") },
        { sessionUpdate: "agent_message", content: [block("abX")] },
      ]);
    }),
  );
  it.effect("refuses Windows requests without a matching Gemini window", () =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) !== "win32") return;
      const fs = yield* FileSystem.FileSystem;
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "k3-windows-" });
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "k3-profile-" });
      const host = windowsHost({ ...(yield* HostProcess.Environment), LOCALAPPDATA: home }, home);
      const spawn = windowsSpawn(host, cwd);
      expect(JSON.stringify([spawn.command, ...spawn.args]).length).toBeLessThan(32767);
      expect(spawn.env.K3_GEMINI_UI.length).toBeLessThan(32767);
      const context = yield* Layer.build(
        Runtime.layer({
          cwd,
          clientInfo: { name: "K3", version: "1" },
          spawn,
        }),
      );
      const runtime = yield* Effect.service(Runtime.AcpSessionRuntime).pipe(
        Effect.provide(context),
      );
      yield* runtime.start();
      yield* runtime.setSessionModel("Neon");
      const invalid = yield* Effect.flip(runtime.setSessionModel("Neon.*"));
      expect(invalid.message).toContain("could not switch models");
      const error = yield* Effect.flip(
        runtime.prompt({ prompt: [{ type: "text", text: "日本語" }] }),
      );
      expect(error.message).toContain("Open an empty Gemini task on Windows");
      expect(yield* fs.readDirectory(cwd)).toEqual([]);
    }),
  );
  it.effect(
    "prepares a self-contained runtime in a fresh home without touching existing installs",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "k3-dock-home-" });
        const root = yield* prepareRuntime(fs, home);
        for (const file of [
          "LICENSE",
          "mcp_server.py",
          "gemini-app-run",
          "run_status.py",
          "ax_helper.swift",
        ]) {
          expect(yield* fs.exists(root + "/" + file)).toBe(true);
        }
        expect(yield* fs.exists(home + "/.local")).toBe(false);
        const before = yield* fs.stat(root + "/ax_helper.swift");
        yield* prepareRuntime(fs, home);
        expect((yield* fs.stat(root + "/ax_helper.swift")).mtime).toEqual(before.mtime);
      }),
  );
  it.effect("Mac の停止処理が同じプロセスの待機票で止まらず、他のプロセスの順番を守る", () =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) === "win32") return;
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "k3-dock-queue-" });
      const root = yield* prepareRuntime(fs, home);
      const script = String.raw`
import os, runpy, sys
os.environ["GEMINI_APP_RUN_STATE_DIR"] = sys.argv[2]
os.environ["GEMINI_APP_STOP_LOCK_WAIT_SEC"] = "0.1"
app = runpy.run_path(sys.argv[1])
queue = app["LOCK_QUEUE_DIR"]
queue.mkdir()
priority = app["LOCK_PRIORITY_HIGH"]
for pid, expected in [(os.getpid(), True), (os.getppid(), False)]:
    ticket = queue / f"{priority}_0000000000000000000_{pid}_000001.ticket"
    ticket.touch()
    with app["fair_lock"]("release-lease", priority, wait_sec=0.1) as acquired:
        assert acquired is expected
    app["release_pool_lease"]("conv", os.getpid())
    assert list(queue.iterdir()) == [ticket]
    ticket.unlink()
`;
      const report = yield* spawnAndCollect(
        "python3",
        ChildProcess.make("python3", ["-I", "-c", script, root + "/gemini-app-run", home]),
      );
      expect(report.code).toBe(0);
    }),
  );
  it.effect("Mac の外側でコマンドと K3 の道具を動かし、中止時に終了して片付ける", () =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) === "win32") return;
      const fs = yield* FileSystem.FileSystem;
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "k3 relay-" });
      const tool = cwd + "/tool";
      yield* fs.writeFileString(
        tool,
        `#!/bin/sh
echo '{"content":[{"type":"text","text":"'"$1 $2 $(wc -c | tr -d ' ')"'"},{"type":"image","mimeType":"image/png","data":"aGk="}]}'
`,
      );
      yield* fs.chmod(tool, 0o755);
      const script = String.raw`
import sys
${hostRelay}
events = []
relay = Relay(sys.argv[1], dict(os.environ, T3_ACP_MCP_NODE=sys.argv[2]), lambda **event: events.append(event))
def k3(*args, **options):
    done = subprocess.run(["sh", str(relay.command), *args], cwd=sys.argv[1], capture_output=True, encoding="utf-8", **options)
    return [done.returncode, done.stdout, done.stderr]
shell = k3("sh", "-", input="echo \"it's 日本語\"; echo bad >&2; exit 3")
called = k3("tool", "task_status", '{"a":"b c"}')
image = Path(json.loads(called[1])["content"][1]["text"].removeprefix("Image saved to "))
waiting = subprocess.Popen(["sh", str(relay.command), "sh", "sleep 60"], stderr=subprocess.PIPE)
while len(events) < 5:
    time.sleep(0.05)
started = time.monotonic()
relay.close(True)
print(json.dumps([shell, json.loads(called[1])["content"][0]["text"], image.read_text(), waiting.wait(10), time.monotonic() - started < 10,
    [event["status"] for event in events], events[2]["rawInput"]["command"], os.listdir(relay.folder) == [image.name]], ensure_ascii=False))
`;
      const report = yield* spawnAndCollect(
        "python3",
        ChildProcess.make("python3", ["-I", "-c", script, cwd, tool]),
      );
      expect(report.code, report.stderr).toBe(0);
      expect(yield* decodeJson(report.stdout)).toEqual([
        [3, "it's 日本語\n", "bad\n"],
        "acp-mcp-call task_status 11",
        "hi",
        1,
        true,
        ["in_progress", "failed", "in_progress", "completed", "in_progress", "failed"],
        'acp-mcp-call task_status - <<\'K3_JSON\'\n{"a":"b c"}\nK3_JSON',
        true,
      ]);
    }),
  );
  it.effect("Windows の外側でコマンドと K3 の道具を動かし、中止時に終了して片付ける", () =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) !== "win32") return;
      const fs = yield* FileSystem.FileSystem;
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "k3 relay-" });
      const environment = yield* HostProcess.Environment;
      const host = windowsHost(environment, yield* HostProcess.HomeDirectory);
      const tool = cwd + "\\tool.cmd";
      yield* fs.writeFileString(
        tool,
        '@echo {"content":[{"type":"text","text":"%1 %2"},{"type":"image","mimeType":"image/png","data":"aGk="}]}\r\n',
      );
      const script = String.raw`
$ErrorActionPreference = 'Stop'
$utf8 = [Text.UTF8Encoding]::new($false)
# 日本語版 Windows の既定から始め、k3 が自分で UTF-8 に切り替えることを確かめる。
[Console]::OutputEncoding = [Text.Encoding]::GetEncoding(932)
. ([scriptblock]::Create($env:K3_GEMINI_RELAY))
$project = $env:K3_GEMINI_PROJECT
$session = 's'
$variables = @{}
Get-ChildItem env: | ForEach-Object { $variables[$_.Name] = $_.Value }
$hostEnv = [pscustomobject]$variables
$guide = Open-Relay
$file = (Get-ChildItem "$project\.gemini-task\k3-*\k3.ps1").FullName
$k3 = [scriptblock]::Create([IO.File]::ReadAllText($file))
Set-Location -LiteralPath $project
$shell = @(& $k3 sh 'Write-Output "it''s 日本語"; exit 3') + $LASTEXITCODE
$called = (ConvertFrom-Json (& $k3 tool task_status '{"a":"b c"}')).content
$image = $called[1].text -replace '^Image saved to ', ''
$dir = [IO.Path]::GetDirectoryName($file)
$null = [IO.Directory]::CreateDirectory("$dir\x.new")
[IO.File]::WriteAllText("$dir\x.new\cwd", $project)
[IO.File]::WriteAllText("$dir\x.new\input", 'Start-Sleep 60')
[IO.Directory]::Move("$dir\x.new", "$dir\x.run")
while (![IO.File]::Exists("$dir\x.run\out")) { Start-Sleep -Milliseconds 50 }
$clock = [Diagnostics.Stopwatch]::StartNew()
$cancelled = $true
Close-Relay
ConvertTo-Json -Compress @($guide.Contains([IO.Path]::GetFileName($dir)),$shell,$called[0].text,[IO.File]::ReadAllText($image),($clock.Elapsed.TotalSeconds -lt 20),@(Get-ChildItem $dir).Count)
`;
      const report = yield* spawnAndCollect(
        host.command,
        ChildProcess.make(host.command, ["-NoProfile", "-NonInteractive", "-Command", script], {
          env: {
            ...environment,
            K3_GEMINI_PROJECT: cwd,
            K3_GEMINI_RELAY: windowsRelay,
            T3_ACP_MCP_CALL: tool,
          },
        }),
      );
      expect(report.code, report.stderr).toBe(0);
      const result = report.stdout.trim().split("\n").at(-1);
      expect(yield* decodeJson(result)).toEqual([
        true,
        ["it's 日本語", "Exit code: 3", 3],
        "task_status -",
        "hi",
        true,
        1,
      ]);
      expect(Array.from(report.stdout.matchAll(/"status":"(\w+)"/gu), (match) => match[1])).toEqual(
        ["in_progress", "failed", "in_progress", "completed", "in_progress", "failed"],
      );
    }),
  );
  it.effect("keeps context within one session and removes the completion marker", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "k3-geminidock-" });
      yield* fs.writeFileString(
        cwd + "/gemini-app-run",
        String.raw`
import sys
from pathlib import Path
assert sys.argv[1:] == ["check"]
Path("gemini-ax-helper").touch()
`,
      );
      yield* fs.writeFileString(
        cwd + "/mcp_server.py",
        String.raw`
import json,os,subprocess,sys
long = None
polls = []
answers = []
def reply(**fields):
    return dict(result=dict(content=[dict(text=json.dumps(fields))]))
def handle_request(request):
    global long
    args = request["params"]["arguments"]
    if request["params"]["name"] == "status":
        if args["task_id"] == "ask":
            # 1 枚目は答えるまで、2 枚目は少しの間だけ、3 枚目はボタンを読めないまま出る。
            if answers:
                polls.append(1)
            step = 0 if not answers else 1 if len(polls) < 3 else 2 if len(polls) < 5 else 3
            waiting = [
                dict(attention_text="Use a remote computer?\nDon't allow / Allow once",attention_details="It runs in the cloud.",attention_choices=["Don't allow","Allow once"]),
                dict(attention_text="Use a remote computer?\nDon't allow / Allow once",attention_choices=["Don't allow","Allow once"]),
                dict(attention_text="Unreadable card"),
                None,
            ][step]
            return reply(status="running" if waiting else "done",task_id="ask",result="ok\nDONE\n",**(dict(waiting,needs_attention=True,attention_read_at=step) if waiting else dict()))
        if args["task_id"] == "missed":
            # 答えは 2 回とも届かない。1 枚目は残り、2 枚目はもう片付いている。
            if answers:
                polls.append(1)
            card = None if len(answers) > 1 else "Stuck" if len(polls) < 3 else "Gone"
            return reply(status="running" if card else "done",task_id="missed",result="ok\nDONE\n",**(dict(needs_attention=True,attention_text=card,attention_details="d",attention_choices=["Stop","Continue"],attention_read_at=len(answers)) if card else dict()))
        if args["task_id"] == "steps":
            polls.append(1)
            return reply(status="running" if len(polls) == 1 else "done",task_id="steps",result="alpha\nbeta\nDONE\n")
        running = long.poll() is None
        return reply(status="running" if running else "cancelled",task_id="t",pid=long.pid,conv_id="c",result="one\ntwo\nhalf")
    if request["params"]["name"] == "answer":
        if args["task_id"] == "missed":
            answers.append(1)
            return reply(answered=False)
        assert args == dict(task_id="ask",card="Use a remote computer?\nDon't allow / Allow once",details="It runs in the cloud.",choice="Allow once")
        answers.append(1)
        return reply(answered=True)
    assert request["params"]["name"] == "dispatch"
    assert args["dir"] == os.getcwd()
    assert os.path.isfile("gemini-ax-helper")
    assert os.path.samefile(os.environ["GEMINI_APP_RUN_BIN"], "gemini-app-run")
    assert os.environ["GEMINI_APP_RUN_ALLOW_OPEN_PANEL"] == "0"
    text = args["brief_text"]
    if text.endswith("long"):
        long = subprocess.Popen([getattr(sys, "_base_executable", sys.executable), "-c", "import time; time.sleep(60)"], stdout=subprocess.DEVNULL)
        return reply(status="running",task_id="t",pid=long.pid)
    if text.endswith("ask"):
        polls.clear()
        return reply(status="running",task_id="ask")
    if text.endswith("missed"):
        polls.clear()
        answers.clear()
        return reply(status="running",task_id="missed")
    if text.endswith("steps"):
        return reply(status="running",task_id="steps")
    if text == "fail":
        return dict(result=dict(isError=True, content=[dict(text="no available slot")]))
    if text == "busy":
        return dict(result=dict(content=[dict(text=json.dumps(dict(status="failed",exit_code=13,error="Another task was still being sent, so this one could not start within 8m00s")))]))
    if text == "stop":
        return dict(result=dict(content=[dict(text=json.dumps(dict(status="failed",exit_code=17,error="wait")))]))
    result = dict(status="done",result=text+"\nmodel="+args.get("model","app")+"\nDONE\n")
    return dict(result=dict(content=[dict(text=json.dumps(result))]))
`,
      );
      const c = yield* Layer.build(
        Runtime.layer({
          cwd,
          clientInfo: { name: "K3", version: "1" },
          clientCapabilities: { elicitation: { form: {} } },
          cancelBehavior: "wait-for-prompt",
          spawn: {
            command: (yield* HostProcess.Platform) === "win32" ? "python" : "python3",
            args: ["-I", "-u", "-c", bridge, cwd],
            cwd,
          },
        }),
      );
      const runtime = yield* Effect.service(Runtime.AcpSessionRuntime).pipe(Effect.provide(c));
      let answer = "";
      const progress = yield* Deferred.make<void>();
      yield* runtime.handleSessionUpdate((n) =>
        Effect.sync(() => {
          answer += JSON.stringify(n);
          return answer.includes("two");
        }).pipe(
          Effect.flatMap((seen) => (seen ? Deferred.succeed(progress, undefined) : Effect.void)),
        ),
      );
      yield* runtime.getEvents().pipe(
        Stream.runForEach((event) =>
          event._tag === "EventStreamBarrier"
            ? Deferred.succeed(event.acknowledge, undefined)
            : Effect.void,
        ),
        Effect.forkScoped,
      );
      const asked: Array<string> = [];
      const missed: Array<string> = [];
      const withdrawn: Array<string> = [];
      yield* runtime.handleElicitation((request, { requestId }) => {
        asked.push(requestId);
        if (request.message !== "Use a remote computer?\n\nIt runs in the cloud.") {
          missed.push(request.message);
          const again = missed.filter((message) => message === request.message).length > 1;
          return again || !request.message.endsWith("\n\nd")
            ? Effect.never
            : Effect.succeed({ action: "accept", content: { answer: "Continue" } });
        }
        if (asked.length > 1) return Effect.never;
        expect(request.message).toBe("Use a remote computer?\n\nIt runs in the cloud.");
        expect(
          parseElicitationForm(
            "requestedSchema" in request && request.requestedSchema,
            "",
          )?.questions[0]?.options.map((option) => option.label),
        ).toEqual(["Don't allow", "Allow once"]);
        return Effect.succeed({ action: "accept", content: { answer: "Allow once" } });
      });
      yield* runtime.handleExtNotification(
        "_geminidock/confirmation_withdrawn",
        Schema.Struct({ requestId: Schema.String }),
        ({ requestId }) => Effect.sync(() => void withdrawn.push(requestId)),
      );
      yield* runtime.start();
      const send = (text: string) => runtime.prompt({ prompt: [{ type: "text", text }] });
      expect((yield* send("first")).stopReason).toBe("end_turn");
      expect(answer).toContain("first");
      expect(answer).toContain("model=app");
      expect(answer).not.toContain("DONE");
      yield* runtime.setSessionModel("Neon");
      answer = "";
      yield* send("second");
      expect(answer).toContain("first");
      expect(answer).toContain("second");
      expect(answer).toContain("model=Neon");
      answer = "";
      const long = yield* Effect.forkChild(send("long"));
      yield* Deferred.await(progress);
      expect(answer).toContain("two");
      expect(answer).not.toContain("half");
      yield* runtime.cancel;
      expect((yield* Fiber.join(long)).stopReason).toBe("cancelled");
      expect(answer).toContain("Could not confirm that Gemini stopped.");
      expect(yield* fs.readFileString(cwd + "/.gemini-task/.gitignore")).toBe("*\n");
      yield* runtime.newSession();
      answer = "";
      yield* send("third");
      expect(answer).not.toContain("first");
      expect(answer).toContain("third");
      answer = "";
      yield* send("steps");
      expect(answer.split("beta")).toHaveLength(2);
      expect(answer).not.toContain("DONE");
      answer = "";
      yield* send("ask");
      expect(answer.split("waiting for your confirmation")).toHaveLength(2);
      expect(answer).toContain("Unreadable card");
      expect(asked).toHaveLength(2);
      expect(withdrawn).toEqual([asked[1]]);
      missed.length = 0;
      answer = "";
      yield* send("missed");
      expect(missed).toEqual(["Stuck\n\nd", "Stuck\n\nd", "Gone\n\nd"]);
      expect(answer.split("waiting for your confirmation")).toHaveLength(2);
      yield* runtime.newSession();
      const failure = yield* Effect.flip(send("fail"));
      expect(failure.message).toContain("no available slot");
      expect(geminiDockPromptFailure(failure)?.message).toBe("no available slot");
      const stopped = yield* Effect.flip(send("stop"));
      expect(geminiDockPromptFailure(stopped)?.message).toContain("waiting for your confirmation");
      const busy = yield* Effect.flip(send("busy"));
      expect(geminiDockPromptFailure(busy)?.message).toMatch(/^This task was not sent/u);
    }),
  );
});

it.effect("guides setup and lists folders without exposing the account", () =>
  Effect.gen(function* () {
    const report = {
      ok: true,
      trusted: true,
      password_required: false,
      gemini_running: true,
      connected_folders: ["/private/project"],
      active_account: "person@example.com",
    };
    const step = (overrides: Partial<typeof report>) =>
      setupReport(JSON.stringify({ ...report, ...overrides })).pipe(
        Effect.map((result) => result.step),
      );
    expect(yield* setupReport(JSON.stringify(report))).toEqual({
      step: "ready",
      folders: ["/private/project"],
    });
    expect(yield* step({ password_required: true, trusted: false })).toBe("locked");
    expect(yield* step({ ok: false, trusted: false })).toBe("accessibility");
    expect(yield* step({ connected_folders: [], gemini_running: false })).toBe("open");
    expect(yield* step({ connected_folders: [] })).toBe("folder");
    expect(yield* step({ gemini_running: false })).toBe("ready");
    expect(yield* step({ ok: false })).toBe("error");
    expect(yield* Effect.isFailure(setupReport("{}"))).toBe(true);
  }),
);

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))(
  "GeminiDock folder menu retry",
  (it) => {
    it.effect("retries when the folder list does not open or misses a connected folder", () =>
      Effect.gen(function* () {
        if ((yield* HostProcess.Platform) === "win32") return;
        const fs = yield* FileSystem.FileSystem;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "k3-dock-retry-home-" });
        const root = yield* prepareRuntime(fs, home);
        const project = yield* fs.makeTempDirectoryScoped({ prefix: "k3-dock-retry-proj-" });
        const stateDir = yield* fs.makeTempDirectoryScoped({ prefix: "k3-dock-retry-state-" });
        const helper = home + "/fake-helper";
        const callsFile = home + "/dispatch-calls.txt";
        yield* fs.writeFileString(
          helper,
          String.raw`#!/usr/bin/env python3
import json, os, pathlib, re, sys

cmd = sys.argv[1] if len(sys.argv) > 1 else ""
if cmd == "resolve-mount":
    dir_arg = sys.argv[sys.argv.index("--dir") + 1]
    print(json.dumps({"ok": True, "code": 0, "mount_dir": dir_arg, "folder_mode": "exact"}))
    sys.exit(0)
if cmd == "dispatch":
    calls_path = pathlib.Path(os.environ["TEST_CALLS_FILE"])
    count = int(calls_path.read_text()) + 1 if calls_path.exists() else 1
    calls_path.write_text(str(count))
    mode = os.environ["TEST_MODE"]
    if count <= 2:
        print(json.dumps({
            "ok": False,
            "code": 13,
            "folder_mode": mode,
            "error": "folder list",
        }))
        sys.exit(13)
    dir_arg = sys.argv[sys.argv.index("--dir") + 1]
    prompt = sys.argv[sys.argv.index("--prompt") + 1]
    m = re.search(r"\.gemini-task/([^/]+)/brief\.md", prompt)
    assert m, prompt
    res_path = pathlib.Path(dir_arg) / ".gemini-task" / m.group(1) / "result.md"
    res_path.write_text("ok\nDONE\n", encoding="utf-8")
    print(json.dumps({
        "ok": True,
        "code": 0,
        "conv_id": "sidebar.conversation.c_test",
        "mount_dir": dir_arg,
        "folder_mode": "exact",
        "dispatch_mode": "new_menu",
    }))
    sys.exit(0)
if cmd == "conv-status":
    print(json.dumps({"ok": True, "code": 0, "gemini_running": True, "conv_found": True, "in_progress": False}))
    sys.exit(0)
print(json.dumps({"ok": True, "code": 0}))
`,
        );
        yield* fs.chmod(helper, 0o755);

        const briefFile = home + "/brief.md";
        yield* fs.writeFileString(briefFile, "ping\n");
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

        const runCli = (mode: "menu_open_failed" | "menu_mismatch") =>
          Effect.scoped(
            Effect.gen(function* () {
              const child = yield* spawner.spawn(
                ChildProcess.make(
                  "python3",
                  [
                    "-I",
                    root + "/gemini-app-run",
                    "--dir",
                    project,
                    "--brief",
                    briefFile,
                    "--allow-folder-menu",
                    "--poll",
                    "0.5",
                  ],
                  {
                    extendEnv: true,
                    env: {
                      HOME: home,
                      GEMINI_APP_RUN_HELPER_BIN: helper,
                      GEMINI_APP_RUN_STATE_DIR: stateDir,
                      GEMINI_APP_FOLDER_MENU_RETRY_WAIT_SECS: "0.05",
                      GEMINI_APP_MAX_FOLDER_MENU_RETRIES: "2",
                      TEST_CALLS_FILE: callsFile,
                      TEST_MODE: mode,
                    },
                  },
                ),
              );
              const [, stderr, code] = yield* Effect.all(
                [
                  Stream.runDrain(child.stdout),
                  Stream.mkString(Stream.decodeText(child.stderr)),
                  child.exitCode.pipe(Effect.map(Number)),
                ],
                { concurrency: "unbounded" },
              );
              return { status: code, stderr };
            }),
          );

        for (const mode of ["menu_open_failed", "menu_mismatch"] as const) {
          const run = yield* runCli(mode);
          expect(run.status, run.stderr).toBe(0);
          expect(yield* fs.readFileString(callsFile)).toBe("3");
          yield* fs.remove(callsFile);
        }
      }),
    );
  },
);
