# Windows PowerShell 5.1。只操作调用者指定的隔离空目录，使用已安装的 CANoe 样式表。
param([Parameter(Mandatory=$true)][string]$Exec64, [Parameter(Mandatory=$true)][string]$Scratch, [string]$Edge)
$ErrorActionPreference = "Stop"
$src = (Resolve-Path (Join-Path $PSScriptRoot "../canoe_test_adapter/scripts/canoe_test")).Path
$dir = (New-Item -ItemType Directory -Path $Scratch).FullName
Add-Type -LiteralPath (Join-Path $src "report_rows.cs") -ReferencedAssemblies System.Xml.dll
Copy-Item -LiteralPath (Join-Path $src "report_pages.html") -Destination $dir

function New-ReportXml {
    return [xml]@"
<testmodule timestamp="0" starttime="0">
  <title>Report</title>
  <testcase timestamp="0"><title>First</title><verdict result="fail"/></testcase>
  <testcase timestamp="1"><title>Existing</title>
    <teststep timestamp="1" result="pass">existing-step</teststep><verdict result="pass"/>
  </testcase>
  <testcase timestamp="2"><title>Last</title><verdict result="pass"/></testcase>
  <verdict result="fail"/>
</testmodule>
"@
}

function Write-TestRows([int]$index, [int]$count) {
    $rows = [ReportRows]::new([IO.File]::Create([ReportRows]::PathFor($dir, $index)))
    try {
        for ($i = 0; $i -lt $count; ++$i) {
            $result = if ($i -eq 500 -or $i -eq 501) { "fail" } elseif ($i -eq 800) { "warn" } else { "pass" }
            $rows.Write($result, [string]$i, "id<&$i", ('行 ' + $i + ' </script><b>&\n下一行\\n'))
        }
        $rows.Complete()
    } finally { $rows.Dispose() }
}

Write-TestRows 0 2
Write-TestRows 2 0
$xml = New-ReportXml
if ([ReportRows]::Prepare($xml, $dir) -ne 2 -or $xml.SelectNodes("//teststep").Count -ne 3 -or
    $xml.SelectSingleNode("//testcase[1]/verdict").PreviousSibling.ident -ne 'id<&1' -or
    (Test-Path -LiteralPath (Join-Path $dir "token"))) { throw "Small report mismatch" }

Write-TestRows 0 10001
Write-TestRows 2 1
$xml = New-ReportXml
if ([ReportRows]::Prepare($xml, $dir) -ne 10002 -or $xml.SelectNodes("//teststep").Count -ne 5) {
    throw "Expected three verdicts, one existing step and one final case"
}
$base = "file:///" + $dir.Replace("\", "/")
$style = "file:///" + $Exec64.Replace("\", "/") + "/Report/onepage.xslt"
& (Join-Path $Exec64 "sabcmd.exe") $style "$base/steps.xml" "$base/layout.html"
if ($LASTEXITCODE -ne 0) { throw "sabcmd exit $LASTEXITCODE" }
if ([ReportRows]::Merge($dir, 3) -ne 10002) { throw "Merge count mismatch" }
$html = [IO.File]::ReadAllText((Join-Path $dir "complete.html"))
if ($html.Contains([IO.File]::ReadAllText((Join-Path $dir "token"))) -or
    !$html.Contains('data-step="500"') -or !$html.Contains('data-step="800"') -or
    [regex]::Matches($html, 'application/octet-stream').Count -ne 22 -or
    [regex]::Matches($html, 'existing-step').Count -ne 1) { throw "Bad layout or anchors" }

# 破坏临时模板时必须明确失败，不能把占位符交付给用户。
[IO.File]::WriteAllText((Join-Path $dir "layout.html"), "<html><body></body></html>")

$rejected = $false
try { [void][ReportRows]::Merge($dir, 3) }
catch { if ($_.Exception.ToString().Contains("Missing CANoe step row")) { $rejected = $true } else { throw } }
if (!$rejected) { throw "Missing row accepted" }
Write-Output "Report row checks passed"

# 指定 Edge 时，只在隔离的无头浏览器里加载本测试生成的合成报告。
if ($Edge) {
    $test = [IO.File]::ReadAllText((Join-Path $PSScriptRoot "canoe_test_report_pages.html"))
    [IO.File]::WriteAllText((Join-Path $dir "browser.html"), $html.Replace("</body>", $test + "</body>"))
    $arguments = @("--headless", "--disable-gpu", "--disable-background-networking",
        "--no-first-run", "--no-default-browser-check", ('--user-data-dir="' + $dir + '\edge-profile"'),
        "--dump-dom", "--virtual-time-budget=10000", ('"' + $base + '/browser.html"'))
    $dom = Join-Path $dir "edge-dom.html"
    $browser = Start-Process -WindowStyle Hidden -FilePath $Edge -ArgumentList $arguments -PassThru -Wait `
        -RedirectStandardOutput $dom -RedirectStandardError (Join-Path $dir "edge.log")
    if ($browser.ExitCode -ne 0 -or ![IO.File]::ReadAllText($dom).Contains("<title>PAGING-OK</title>")) {
        throw "Page navigation test failed. See $dom"
    }
    Write-Output "Page navigation checks passed"
}
