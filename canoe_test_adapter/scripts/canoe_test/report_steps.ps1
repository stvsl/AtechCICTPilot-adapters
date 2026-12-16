# 只处理插件准备的临时副本；不修改原生报告和单独发布的 XML。
param([Parameter(Mandatory=$true)][string]$Viewer)
$ErrorActionPreference = "Stop"
$dir = (Get-Location).Path
$xml = New-Object System.Xml.XmlDocument
$xml.XmlResolver = $null
$reader = [Xml.XmlReader]::Create((Join-Path $dir "source.xml"))
try { $xml.Load($reader) } finally { $reader.Dispose() }
$cases = $xml.SelectNodes("//testcase")
if (!$xml.SelectSingleNode("//testcase[not(.//teststep)]")) { exit 0 }
$id = [Guid]$xml.DocumentElement.GetAttribute("reportuniqueid")
if ($id -eq [Guid]::Empty) { throw "Missing report ID" }

# 从所选查看器的离线包中只提取 net48 接口，不联网或注册程序集。
$homeDir = Split-Path -LiteralPath $Viewer
$packages = Get-ChildItem -LiteralPath (Join-Path $homeDir "API Packages") -Filter "Vector.ReportViewer.DataApi.*.nupkg" -File
if (@($packages).Count -ne 1) { throw "Expected one Vector.ReportViewer.DataApi package" }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($packages.FullName)
$dll = Join-Path $dir "Vector.ReportViewer.DataApi.dll"
try {
    $entry = $zip.GetEntry("lib/net48/Vector.ReportViewer.DataApi.dll")
    if (!$entry) { throw "Missing net48 DataApi" }
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dll)
} finally { $zip.Dispose() }
$env:Path = $homeDir + ";" + $env:Path
foreach ($name in "EntityFramework", "Devart.Data", "Devart.Data.SQLite", "Devart.Data.SQLite.Entity.EF6",
                  "NLog", "Microsoft.Maui.Graphics", "System.Resources.Extensions") {
    $path = Join-Path $homeDir ($name + ".dll")
    if (Test-Path -LiteralPath $path) { [void][Reflection.Assembly]::LoadFrom($path) }
}
[void][Reflection.Assembly]::LoadFrom($dll)
$api = [Vector.ReportViewer.DataApi.RvAPI]::get_Instance()
$report = $null
foreach ($file in Get-ChildItem -LiteralPath $dir -Filter "*.vtestreport" -File) {
    $candidate = $api.OpenTestReport($file.FullName)
    if ($candidate.UniqueId -eq $id) { $report = $candidate; break }
}
if (!$report) { throw "No matching native report: $id" }

# 按原始树顺序访问，保留命令和分组下的嵌套步骤，不跨用例收集。
function Read-Cases($node) {
    foreach ($child in $node.TreeChildren) {
        # XML 将跳过的分支写作 skipped，不纳入已执行用例的位置匹配。
        if ($child.IsSkipped) { continue }
        if ($child -is [Vector.ReportViewer.DataApi.TestCase]) { $child }
        else { Read-Cases $child }
    }
}
function Read-Steps($node) {
    foreach ($child in $node.Children) {
        if ($child -is [Vector.ReportViewer.DataApi.TestCase]) { continue }
        if ($child -is [Vector.ReportViewer.DataApi.TestStep]) { $child }
        Read-Steps $child
    }
}
$nativeCases = @(Read-Cases $report)
if ($nativeCases.Count -ne $cases.Count) {
    throw "Test case count mismatch: native=$($nativeCases.Count), XML=$($cases.Count)"
}
$count = 0
for ($i = 0; $i -lt $cases.Count; ++$i) {
    $case = $cases[$i]
    $native = $nativeCases[$i]
    if ($case.SelectSingleNode(".//teststep")) { continue }
    if ($case.title -cne $native.Title -or !$case.HasAttribute("timestamp") -or
        [Math]::Abs([double]$case.timestamp - $native.BeginTime.Seconds) -gt 0.00001) {
        throw "Test case identity mismatch at index $i"
    }
    $anchor = $case.SelectSingleNode("verdict")
    foreach ($step in Read-Steps $native) {
        $row = $xml.CreateElement("teststep")
        $row.SetAttribute("timestamp", [string]$step.BeginTime.Seconds)
        $row.SetAttribute("ident", [string]$step.Ident)
        $row.SetAttribute("result", $step.Verdict.ToString().ToLowerInvariant())
        $row.InnerText = $step.Title
        [void]$case.InsertBefore($row, $anchor)
        ++$count
    }
}
if ($count -gt 0) {
    $xml.Save((Join-Path $dir "steps.xml"))
    Write-Output $count
}
