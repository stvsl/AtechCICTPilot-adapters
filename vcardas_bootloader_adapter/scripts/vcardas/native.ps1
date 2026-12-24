param(
    [ValidateSet('guard', 'find', 'process', 'collect', 'waitExit')]
    [string] $Action,
    [string] $RequestFile
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

function Assert-PlainPath([string] $Path) {
    $full = [IO.Path]::GetFullPath($Path)
    $current = $full
    while ($current) {
        if (Test-Path -LiteralPath $current) {
            $item = Get-Item -LiteralPath $current -Force
            if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
                throw "拒绝通过符号链接或目录联接访问文件：$current"
            }
        }
        $parent = [IO.Path]::GetDirectoryName($current)
        if ($parent -eq $current) { break }
        $current = $parent
    }
    return $full
}

function Join-SafePath([string] $Root, [string] $Relative) {
    if ([string]::IsNullOrWhiteSpace($Relative) -or [IO.Path]::IsPathRooted($Relative) -or
            $Relative -match '(^|[\\/])\.\.?([\\/]|$)' -or $Relative.Contains(':')) {
        throw "无效的相对路径：$Relative"
    }
    $base = (Assert-PlainPath $Root).TrimEnd('\')
    $path = Assert-PlainPath ([IO.Path]::Combine($base, $Relative))
    if (-not $path.StartsWith($base + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw "路径超出目标目录：$Relative"
    }
    return $path
}

function Get-TreeFiles([string] $Root) {
    $null = Assert-PlainPath $Root
    foreach ($item in Get-ChildItem -LiteralPath $Root -Force) {
        $null = Assert-PlainPath $item.FullName
        if ($item.PSIsContainer) {
            Get-TreeFiles $item.FullName
        } else {
            $item
        }
    }
}

function Copy-Tree([string] $Source, [string] $Destination) {
    $sourceRoot = (Assert-PlainPath $Source).TrimEnd('\')
    $null = Assert-PlainPath $Destination
    $null = [IO.Directory]::CreateDirectory($Destination)
    foreach ($item in Get-ChildItem -LiteralPath $sourceRoot -Force) {
        $path = Join-SafePath $Destination $item.Name
        $null = Assert-PlainPath $item.FullName
        if ($item.PSIsContainer) {
            Copy-Tree $item.FullName $path
        } else {
            [IO.File]::Copy($item.FullName, $path, $true)
        }
    }
}

function Write-JsonFile([string] $Path, $Value) {
    [IO.File]::WriteAllText($Path, (ConvertTo-Json -Depth 30 -InputObject $Value),
        [Text.UTF8Encoding]::new($false))
}

function Get-ProcessIdentity([int] $ProcessId, [bool] $RequireEmpty = $false) {
    $process = Get-Process -Id $ProcessId -ErrorAction Stop
    $result = @{pid = $process.Id; path = $process.Path
        startedAt = $process.StartTime.ToUniversalTime().Ticks.ToString()}
    if (-not $result.path) { throw "无法读取进程 $ProcessId 的程序路径" }
    if ($RequireEmpty) {
        # Ready 和空配置树均不能证明旧工程已关闭；只读检查工程关闭命令的可用状态。
        Add-Type -AssemblyName UIAutomationClient
        Add-Type -AssemblyName UIAutomationTypes
        $process.Refresh()
        if ($process.MainWindowHandle -eq 0) { throw '无法读取主窗口，不能确认旧工程已关闭' }
        $window = [Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
        $elements = $window.FindAll([Windows.Automation.TreeScope]::Descendants,
            [Windows.Automation.Condition]::TrueCondition)
        $close = @()
        $open = @()
        $startPage = @()
        foreach ($element in $elements) {
            $state = $element.Current
            if ($state.AutomationId -match '^CloseProject(Command)?$' -or
                    $state.Name -match '^(关闭工程|关闭项目|Close [Pp]roject)$') {
                $close += @{name = $state.Name; enabled = $state.IsEnabled
                    offscreen = $state.IsOffscreen}
            }
            if ($state.AutomationId -match '^OpenProject(Command)?$' -or
                    $state.Name -match '^(打开工程|打开项目|Open [Pp]roject)$') {
                $open += @{name = $state.Name; enabled = $state.IsEnabled
                    offscreen = $state.IsOffscreen}
            }
            # 当前版本的空窗口显示启动页，不创建工程菜单命令；该图像只在启动页可见。
            if ($state.AutomationId -eq 'openProjectImage') {
                $startPage += @{name = $state.Name; enabled = $state.IsEnabled
                    offscreen = $state.IsOffscreen}
            }
        }
        $menuEvidence = $close.Count -gt 0 -and
            @($close | Where-Object { $_.enabled }).Count -eq 0 -and
            @($open | Where-Object { $_.enabled }).Count -gt 0
        $startPageEvidence = @($startPage | Where-Object {
            $_.enabled -and -not $_.offscreen
        }).Count -gt 0 -and @($close | Where-Object {
            $_.enabled -and -not $_.offscreen
        }).Count -eq 0
        $result.emptyProject = $menuEvidence -or $startPageEvidence
        $result.evidence = @{closeProject = $close; openProject = $open
            startPage = $startPage; mode = if ($menuEvidence) { 'menu' }
                elseif ($startPageEvidence) { 'startPage' } else { 'none' }}
        if (-not $result.emptyProject) {
            throw '检测到旧工程或无法确认窗口为空；请手动关闭旧工程，并保持空白启动页或工程菜单可访问后重试'
        }
    }
    return $result
}

function Copy-Report($Request) {
    if ([string]::IsNullOrWhiteSpace($Request.source) -or -not [IO.Path]::IsPathRooted($Request.source)) {
        throw '报告路径必须为绝对路径'
    }
    $source = Assert-PlainPath $Request.source
    $output = Assert-PlainPath $Request.output
    $item = Get-Item -LiteralPath $source
    $sources = @($item)
    if (-not $item.PSIsContainer) {
        if ($item.Length -eq 0) { throw "报告文件为空：$source" }
        $parent = [IO.Path]::GetDirectoryName($source)
        foreach ($name in @(($item.BaseName + '_files'), 'assets', 'css', 'js', 'images', 'Data')) {
            $candidate = Join-SafePath $parent $name
            if (Test-Path -LiteralPath $candidate -PathType Container) {
                $sources += Get-Item -LiteralPath $candidate
            }
        }
    }
    $files = @($sources | ForEach-Object {
        if ($_.PSIsContainer) { Get-TreeFiles $_.FullName } else { $_ }
    })
    if ($files.Count -eq 0) { throw "报告目录中没有文件：$source" }
    $total = ($files | Measure-Object -Property Length -Sum).Sum
    if ($total -le 0) { throw "报告内容为空：$source" }
    $null = [IO.Directory]::CreateDirectory($output)
    foreach ($part in $sources) {
        $destination = Join-SafePath $output $part.Name
        if ($part.PSIsContainer) { Copy-Tree $part.FullName $destination }
        else { [IO.File]::Copy($part.FullName, $destination, $true) }
    }
    return @{files = $files.Count; bytes = $total}
}

function Invoke-NativeAction([string] $Name, $Request) {
    switch ($Name) {
        'guard' {
            # 所有任务共用 localhost:8777；沿用全局互斥名，避免与旧版本同时控制同一个 DAS 实例。
            $mutex = [Threading.Mutex]::new($false, 'Global\AtechCICTPilot.VCarDASBootloader')
            $acquired = $false
            try {
                try { $acquired = $mutex.WaitOne(0) }
                catch [Threading.AbandonedMutexException] { $acquired = $true }
                if (-not $acquired) { throw '另一个任务正在独占 VCarDAS 本机控制端口 localhost:8777' }
                Write-JsonFile $Request.readyPath @{locked = $true}
                while ($true) { Start-Sleep -Milliseconds 250 }
            } finally {
                if ($acquired) { $mutex.ReleaseMutex() }
                $mutex.Dispose()
            }
        }
        'process' { return Get-ProcessIdentity $Request.processId $Request.requireEmpty }
        'find' {
            $name = [IO.Path]::GetFileNameWithoutExtension($Request.executable)
            return ,@(Get-Process -Name $name -ErrorAction SilentlyContinue | ForEach-Object {
                Get-ProcessIdentity $_.Id
            })
        }
        'collect' { return Copy-Report $Request }
        'waitExit' {
            $deadline = [DateTime]::UtcNow.AddSeconds(30)
            do {
                $process = Get-Process -Id $Request.processId -ErrorAction SilentlyContinue
                if (-not $process -or $process.StartTime.ToUniversalTime().Ticks.ToString() -ne $Request.startedAt) {
                    return @{exited = $true}
                }
                Start-Sleep -Milliseconds 100
            } while ([DateTime]::UtcNow -lt $deadline)
            throw '请求退出后工具进程仍未结束'
        }
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    try {
        $request = Get-Content -LiteralPath $RequestFile -Raw -Encoding UTF8 | ConvertFrom-Json
        $result = Invoke-NativeAction $Action $request
        ConvertTo-Json -Depth 30 -Compress -InputObject $result
    } catch {
        [Console]::Error.WriteLine($_.Exception.Message)
        exit 1
    }
}
