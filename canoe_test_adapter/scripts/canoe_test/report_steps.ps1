# 查看器和 DataApi 都可能迁移文件，只在本轮临时副本上操作。
param([string]$Viewer, [switch]$Merge)
$ErrorActionPreference = "Stop"
$dir = (Get-Location).Path
$rows = Join-Path $dir "report_rows.cs"
$xml = New-Object System.Xml.XmlDocument
$xml.XmlResolver = $null
$reader = [Xml.XmlReader]::Create((Join-Path $dir "source.xml"))
try { $xml.Load($reader) } finally { $reader.Dispose() }
$cases = $xml.SelectNodes("//testcase")
$dll = Join-Path $dir "Vector.ReportViewer.DataApi.dll"

if ($Merge) {
    Add-Type -LiteralPath $rows -ReferencedAssemblies System.Xml.dll
    [ReportRows]::Merge($dir, $cases.Count)
    exit 0
}
if (!$xml.SelectSingleNode("//testcase[not(.//teststep)]")) { exit 0 }
$id = [Guid]$xml.DocumentElement.GetAttribute("reportuniqueid")
if ($id -eq [Guid]::Empty) { throw "Missing report ID" }

# 只从所选查看器的离线包提取一次 net48 接口，不联网或注册程序集。
$homeDir = Split-Path -LiteralPath $Viewer
$packages = Get-ChildItem -LiteralPath (Join-Path $homeDir "API Packages") -Filter "Vector.ReportViewer.DataApi.*.nupkg" -File
if (@($packages).Count -ne 1) { throw "Expected one Vector.ReportViewer.DataApi package" }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($packages.FullName)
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
Add-Type -LiteralPath $rows,(Join-Path $dir "report_steps.cs") -ReferencedAssemblies $dll,System.Xml.dll
$api = [Vector.ReportViewer.DataApi.RvAPI]::get_Instance()
foreach ($file in Get-ChildItem -LiteralPath $dir -Filter "*.vtestreport" -File) {
    $candidate = $api.OpenTestReport($file.FullName)
    try {
        if ($candidate.UniqueId -ne $id) { continue }
        [ReportSteps]::Extract($candidate, $cases, $dir)
    } finally { $candidate.Dispose() }
    [ReportRows]::Prepare($xml, $dir)
    exit 0
}
throw "No matching native report: $id"
