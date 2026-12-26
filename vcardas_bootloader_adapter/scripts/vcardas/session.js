import * as task from "@atech/task";
import {RpcConnection} from "./rpc.js";

// 取消后宿主以独立令牌执行收尾，不能无限等无响应的工具。
const CLEANUP_WAIT_MS = 120000;
const SDK_CONTROL_SECONDS = 300;
const CONTROL_PENDING = "Test module control timed out; an executed command was not retried or cancelled.";

function nativePath(value) {
    return String(value).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function requireObject(value, description) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error(`${description} 返回结构无效`);
    }
    return value;
}

function isTestModule(node) {
    return node.Type === "CaplTest" || node.UsingXmlSetting === true;
}

export function flattenTree(nodes) {
    if (!Array.isArray(nodes)) { throw new Error("测试配置树不是数组"); }
    const ids = new Set();
    const result = [];
    function visit(values, parentId = null) {
        for (const node of values) {
            requireObject(node, "测试配置节点");
            if (typeof node.Id !== "string" || !node.Id || ids.has(node.Id)
                    || typeof node.Name !== "string" || typeof node.Type !== "string"
                    || !Array.isArray(node.Children)) {
                throw new Error("测试配置树节点缺少标识或重复");
            }
            ids.add(node.Id);
            result.push({...node, parentId});
            visit(node.Children, node.Id);
        }
    }
    visit(nodes);
    return result;
}

function selectedCaseCount(nodes, moduleName) {
    const source = `${moduleName} 的 TestModuleCases`;
    if (!Array.isArray(nodes)) { throw new Error(`${source} 返回的用例树不是数组`); }
    let count = 0;
    function visit(rows, parentEnabled = true, parentSelected = true) {
        for (const row of rows) {
            const {Path: path, Children: children, IsEnable: enabled, IsActive: active} =
                requireObject(row, `${source} 用例节点`);
            if (typeof path !== "string" || !path) {
                throw new Error(`${source} 用例节点缺少有效 Path`);
            }
            const location = `${source} 用例 ${path}`;
            if (children !== null && !Array.isArray(children)) {
                throw new Error(`${location} 的 Children 应为数组或 null`);
            }
            if (typeof enabled !== "boolean") {
                throw new Error(`${location} 的 IsEnable 应为布尔值`);
            }
            if (active !== null && typeof active !== "boolean") {
                throw new Error(`${location} 的 IsActive 应为布尔值或 null`);
            }
            // SDK 可用 null 表示叶子没有子项，以及用例组处于部分勾选状态。
            const available = parentEnabled && enabled;
            const selected = parentSelected && active !== false;
            if (children?.length) {
                visit(children, available, selected);
            } else if (available) {
                if (!selected || active !== true) {
                    throw new Error(`${moduleName} 可用用例没有被选中：${path}`);
                }
                ++count;
            }
        }
    }
    visit(nodes);
    if (count === 0) { throw new Error(`${moduleName} 没有可用的叶子用例`); }
    return count;
}

export class VcardasSession {
    constructor(native, {
        taskApi = task, rpcFactory, now = taskApi.monotonicMs, pollMs = 500
    } = {}) {
        this.native = native;
        this.task = taskApi;
        this.rpcFactory = rpcFactory ?? (() => new RpcConnection({
            taskApi, checkWaiting: (method, elapsed) => this.checkWaiting(method, elapsed)
        }));
        this.now = now;
        this.pollMs = pollMs;
        this.rpc = null;
        this.identity = null;
        this.candidate = null;
        this.projectFiles = null;
        this.process = null;
        this.claimed = false;
        this.measurementRequested = false;
        this.inFlight = null;
        this.modules = new Map();
        this.stopRequested = false;
        this.cleaning = false;
        this.executable = "";
    }

    checkWaiting(description, elapsed) {
        if (this.cleaning) {
            if (elapsed >= CLEANUP_WAIT_MS) { throw new Error(`收尾等待${description}超时`); }
            return;
        }
        this.task.checkCancelled();
        this.native.checkGuard();
        if (this.process && !this.native.running(this.process)) {
            throw new Error(`等待${description}时本次启动的 VCarDAS 已退出`);
        }
    }

    wait(read, accept, description) {
        const started = this.now();
        let nextLog = 15000;
        while (true) {
            this.checkWaiting(description, this.now() - started);
            const result = read();
            if (accept(result)) { return result; }
            const elapsed = this.now() - started;
            if (elapsed >= nextLog) {
                this.task.info(`等待${description}，已等待 ${Math.floor(elapsed / 1000)} 秒`);
                nextLog = elapsed + 15000;
            }
            this.task.sleep(this.pollMs);
        }
    }

    checkControl(method) {
        if (!this.identity) { throw new Error(`尚未核验进程身份，不能调用 ${method}`); }
        this.checkWaiting(method, 0);
    }

    call(method, parameters = [], warnings = false) {
        this.checkControl(method);
        return this.rpc.call(method, parameters, warnings);
    }

    waitForBackground(description) {
        // SDK 单次等待必须在 (0, 900] 秒。只有该只读接口明确报告仍忙才继续查询。
        this.task.info(`${description}：等待 VCarDAS 后台任务和数据库预解析完成`);
        this.wait(() => {
            try {
                const idle = requireObject(this.call("BackgroundWaitIdle", [10]), "BackgroundWaitIdle");
                if (typeof idle.Idle !== "boolean" || [idle.RunningCount, idle.PreparseCount]
                    .some(count => count !== undefined && (!Number.isInteger(count) || count < 0))) {
                    throw new Error("BackgroundWaitIdle 返回的后台状态无效");
                }
                return idle.Idle && !idle.RunningCount && !idle.PreparseCount;
            } catch (error) {
                if (error?.sdkMessage?.startsWith("Background tasks are still running: ")) { return false; }
                throw error;
            }
        }, idle => idle, `${description}的 VCarDAS 后台任务和数据库预解析完成`);
    }

    verify(status, requireEmpty = false) {
        requireObject(status, "ApplicationStatus");
        if (!Number.isInteger(status.ProcessId) || status.ProcessId <= 0
                || typeof status.Ready !== "boolean") {
            throw new Error("ApplicationStatus 缺少有效 PID 或 Ready");
        }
        if (status.ProcessId !== this.candidate.pid) {
            throw new Error("SDK 服务端 PID 与目标进程不一致");
        }
        const actual = this.native.inspect(status.ProcessId, requireEmpty);
        if (actual.pid !== status.ProcessId || actual.startedAt !== this.candidate.startedAt
                || nativePath(actual.path) !== nativePath(this.executable)) {
            throw new Error("SDK 进程身份、启动时间或程序路径不匹配");
        }
        if (requireEmpty && actual.emptyProject !== true) {
            throw new Error("检测到旧工程或无法确认窗口为空，请先手动关闭旧工程");
        }
        return actual;
    }

    connect(executable) {
        this.executable = executable;
        this.rpc = this.rpcFactory();
        this.task.checkCancelled();
        this.native.checkGuard();
        const processes = this.native.find(executable);
        if (!Array.isArray(processes) || processes.length > 1) {
            throw new Error("不能确认唯一的 VCarDAS 目标实例");
        }
        if (processes.length === 0) {
            this.task.checkCancelled();
            this.native.checkGuard();
            this.process = this.native.start(executable);
            this.candidate = this.native.inspect(this.process.pid);
        } else {
            this.candidate = processes[0];
        }
        const target = requireObject(this.candidate, "VCarDAS 进程检查");
        if (!Number.isInteger(target.pid) || target.pid <= 0 || !target.startedAt
                || (this.process && target.pid !== this.process.pid)
                || nativePath(target.path) !== nativePath(executable)) {
            throw new Error("VCarDAS 目标进程身份、启动时间或程序路径不匹配");
        }
        const authorized = !!this.process && nativePath(target.path).endsWith("/vcardas2.exe")
            && this.native.disclaimerAuthorized();
        this.task.info(`${this.process ? "已启动" : "已找到"} VCarDAS（PID ${target.pid}），等待 SDK 就绪`);
        let invoked = false;
        let connected = false;
        this.identity = this.wait(() => {
            if (!connected) {
                // 端口未监听时不发起握手，避免普通冷启动被宿主记录为外部调用超时。
                const state = this.native.startup(target, authorized && !invoked, invoked);
                if (state === "accepted" && authorized && !invoked) {
                    invoked = true;
                    this.task.info("已按本机授权确认新启动的 VCarDAS 免责声明，等待 SDK 监听");
                    return null;
                }
                if (state === "waiting") { return null; }
                if (state !== "listening") { throw new Error("VCarDAS 启动检查返回未知状态"); }
                this.task.checkCancelled();
                this.native.checkGuard();
                try { this.rpc.open(3000); connected = true; }
                catch (error) {
                    if (!error || !["IO_ERROR", "TIMEOUT"].includes(error.code)) { throw error; }
                    return null;
                }
            }
            // 只重试连接建立；错误身份和损坏响应不能降级为启动重试。
            const status = this.rpc.call("ApplicationStatus");
            const identity = this.verify(status, status?.Ready === true);
            return status.Ready ? identity : null;
        }, (value) => value !== null, "VCarDAS 就绪（请检查启动窗口及 localhost:8777）");
        // 通过空窗口检查后才允许停止初始测量，不能操作用户尚未关闭的旧工程。
        this.claimed = true;
        this.ensureStoppedForSetup("打开工程前", false);
    }

    openProject(projectPath) {
        if (!this.claimed) { throw new Error("未取得空窗口，不能打开工程"); }
        if (this.call("OpenProject", [projectPath], true) !== true) {
            throw new Error("OpenProject 未确认工程打开成功");
        }
        this.waitForBackground("打开工程后");
        this.ensureStoppedForSetup("打开工程后");
        this.call("TestSetupOpen");
    }

    prepareModules(targets, prepareProjectFiles) {
        this.ensureStoppedForSetup("清理模块前");
        const before = flattenTree(this.call("TestSetupTree"));
        const environments = before.filter((node) => node.Name === "Test Environment"
            && node.Type === "Folder" && node.parentId === null);
        if (environments.length !== 1) {
            throw new Error("工程中必须存在唯一的 Test Environment 测试环境");
        }
        this.environmentId = environments[0].Id;
        this.existingNodeIds = new Set(before.map((node) => node.Id));
        // 先检查整批别名，防止第二个控制器与工程原有登记重名却已刷完第一个。
        try {
            const occupied = this.userFileIndex();
            for (const target of targets) {
                for (const file of target.files) {
                    const key = file.name.toLowerCase();
                    if (occupied.has(key)) { throw new Error(`用户文件名已占用：${file.name}`); }
                    occupied.set(key, file);
                }
            }
        } catch (error) {
            // 只有只读查询明确返回缺少方法才能使用旧 SDK 的工程登记表。写请求失败不得切换途径。
            if (error?.missingMethod !== "UserFileList" || !prepareProjectFiles) { throw error; }
            this.task.info("当前 SDK 未提供 UserFileList，使用任务工程副本的 Flushfiles 登记表");
            this.ensureStoppedForSetup("登记工程用户文件前");
            this.projectFiles = prepareProjectFiles();
        }

        // 只操作本次解压的工程副本。删除模块根节点即可，不重复删除其随附子项。
        const removed = new Set();
        const folders = new Map();
        const modules = [];
        for (const node of before) {
            if (node.Type === "Folder" && isTestModule(node)) {
                throw new Error(`测试环境或文件夹类型矛盾：${node.Name}`);
            }
            if (removed.has(node.parentId)) {
                removed.add(node.Id);
            } else if (isTestModule(node)) {
                modules.push(node);
                removed.add(node.Id);
            } else if (node.Type === "Folder") {
                folders.set(node.Id, node);
            } else {
                throw new Error(`未知的测试配置节点：${node.Name} (${node.Type})`);
            }
        }
        this.task.info(`清理任务工程中的 ${modules.length} 个旧测试模块，保留环境和文件夹`);
        for (const node of modules) {
            this.call("TestSetupDelete", [node.Id]);
        }
        const after = flattenTree(this.call("TestSetupTree"));
        // 删掉子模块会改变父目录的勾选状态，不能据此误判为目录损坏。
        if (after.length !== folders.size || after.some((node) => {
            const old = folders.get(node.Id);
            return !old || node.Type !== "Folder" || node.Name !== old.Name
                || node.parentId !== old.parentId || isTestModule(node);
        })) {
            throw new Error("旧模块未清空或工程测试环境结构已变化");
        }
    }

    measurementRunning() {
        const running = this.call("Running");
        if (typeof running !== "boolean") { throw new Error("Running 返回的测量状态无效"); }
        return running;
    }

    ensureStoppedForSetup(description, projectOpen = true) {
        if (this.measurementRequested || this.inFlight) {
            throw new Error("上一轮测量或测试尚未收尾，拒绝修改工程");
        }
        if (!this.measurementRunning()) { return; }
        if (!this.claimed) { throw new Error("未接管 VCarDAS，拒绝停止测量"); }
        this.task.info(`${description}检测到测量开启，正在停止测量并等待实验销毁`);
        // 纳入同一收尾流程。即使 Stop 回包丢失，也只补查状态，不重发命令。
        this.measurementRequested = true;
        this.stopRequested = false;
        this.stopMeasurement();
        if (projectOpen) { this.waitForBackground(`${description}停止测量后`); }
        this.assertStopped();
        this.task.info(`${description}已确认测量关闭、实验已销毁`);
    }

    assertStopped() {
        if (this.measurementRequested || this.measurementRunning()) {
            throw new Error("测量尚未停止或实验未销毁，拒绝修改工程或启动下一轮");
        }
    }

    userFileIndex() {
        const entries = this.call("UserFileList");
        if (!Array.isArray(entries)) { throw new Error("UserFileList 未返回文件列表"); }
        const index = new Map();
        for (const item of entries) {
            if (!item || typeof item.RelativePath !== "string" || !item.RelativePath
                    || typeof item.IsFolder !== "boolean") {
                throw new Error("UserFileList 登记项无效");
            }
            const key = nativePath(item.RelativePath);
            if (index.has(key)) { throw new Error(`用户文件登记重复：${item.RelativePath}`); }
            index.set(key, item);
        }
        return index;
    }

    registerFiles(files) {
        if (this.projectFiles) { return this.verifyFiles(files); }
        const before = this.userFileIndex();
        for (const file of files) {
            if (before.has(file.name.toLowerCase())) {
                throw new Error(`拒绝覆盖已有用户文件：${file.name}`);
            }
        }
        for (const file of files) {
            // 只传 DAS 本机绝对路径，省略目录即根目录。失败或超时均不重发。
            const result = this.call("UserFileAdd", [file.path]);
            if (result === false) { throw new Error(`导入用户文件失败：${file.name}`); }
        }
        return this.verifyFiles(files);
    }

    verifyFiles(files) {
        if (this.projectFiles) { return this.projectFiles.verify(files); }
        const after = this.userFileIndex();
        return files.map((file) => {
            const item = after.get(file.name.toLowerCase());
            if (!item || item.IsFolder || item.RelativePath !== file.name || item.SourceExists !== true
                    || typeof item.SourcePath !== "string" || nativePath(item.SourcePath) !== nativePath(file.path)) {
                throw new Error(`用户文件登记与本轮来源不一致：${file.name}`);
            }
            return {key: file.key, name: file.name, sourceUri: file.sourceUri, uri: file.uri};
        });
    }

    configureTarget(target) {
        const name = target.moduleName;
        this.waitForBackground(`${name} 配置前`);
        this.ensureStoppedForSetup(`${name} 配置前`);
        const id = this.call("TestSetupInsertModule", [this.environmentId, name, false]);
        if (typeof id !== "string" || !id || this.existingNodeIds.has(id)) {
            throw new Error(`${name} 未返回新的模块节点 ID`);
        }
        this.existingNodeIds.add(id);
        if (this.call("TestModuleConfigure", [id, target.scriptPath, [target.dllPath], false]) === false) {
            throw new Error(`${name} 配置 CAPL 与 DLL 失败`);
        }
        this.waitForBackground(`${name} 配置后`);
        this.task.info(`${name}：逐项导入并核对四个工程用户文件`);
        target.onFiles(this.registerFiles(target.files));
        this.waitForBackground(`${name} 编译前`);
        // 配置和文件登记期间可能自动开启测量，必须在最后一次后台等待后重新查询。
        this.ensureStoppedForSetup(`${name} 编译前`);
        this.task.info(`${name}：测量已关闭，编译并全选可执行用例`);
        const compiled = this.call("TestModuleCompile", [id]);
        target.onCompile(compiled);
        if (!compiled || compiled.Success !== true || compiled.NodeId !== id || !compiled.Artifact) {
            throw new Error(`${name} 编译失败，请查看编译诊断`);
        }
        this.waitForBackground(`${name} 编译后`);
        this.call("TestModuleSetCaseActive", [id, "", true]);
        const count = selectedCaseCount(this.call("TestModuleCases", [id]), name);
        this.modules.set(id, name);
        this.selectModule(id);
        // 编译和后台预解析可能耗时较长，最后一次等待结束后再核对来源。
        this.waitForBackground("启动测量前");
        this.verifyFiles(target.files);
        return {id, name, count};
    }

    selectModule(id) {
        const readModules = () => {
            const tree = flattenTree(this.call("TestSetupTree"));
            const modules = tree.filter(isTestModule);
            if (modules.length !== this.modules.size || modules.some((node) =>
                this.modules.get(node.Id) !== node.Name || node.parentId !== this.environmentId
                || node.Type !== "CaplTest" || node.UsingXmlSetting === true)
                || tree.some((node) => node.Type !== "Folder" && !isTestModule(node))) {
                throw new Error("工程模块与本次新建的刷写模块不一致");
            }
            return modules;
        };
        for (const node of readModules()) {
            if (node.Id !== id && node.IsActive !== false) {
                this.call("TestSetupSetActive", [node.Id, false]);
            }
        }
        this.call("TestSetupSetActive", [id, true]);
        for (const node of readModules()) {
            if (node.IsActive !== (node.Id === id)) {
                throw new Error(`测试模块勾选范围校验失败：${node.Name}`);
            }
        }
    }

    waitForMeasurement(running) {
        this.wait(() => this.measurementRunning(), state => state === running, running ? "测量启动" : "测量停止");
    }

    startMeasurement() {
        this.assertStopped();
        this.measurementRequested = true;
        this.stopRequested = false;
        this.call("Start");
        this.waitForMeasurement(true);
    }

    stopMeasurement() {
        if (!this.measurementRequested) { return; }
        // Stop 的回包可能丢失。收尾时只补查状态，不重复发出已经提交的停止命令。
        if (!this.stopRequested) {
            this.checkControl("Stop");
            this.stopRequested = true;
            if (this.rpc.call("Stop") === false) { throw new Error("VCarDAS 拒绝停止测量"); }
        }
        this.waitForMeasurement(false);
        let consecutive = 0;
        this.wait(() => this.call("DeviceExperimentDestroyStatus"), (value) => {
            if (!value || !["Destroyed", "Present", "Unavailable", "Unknown"].includes(value.State)) {
                throw new Error("实验销毁状态无效");
            }
            consecutive = value.State === "Destroyed" ? consecutive + 1 : 0;
            return consecutive >= 2;
        }, "实验连续两次销毁确认");
        this.measurementRequested = false;
    }

    validateProgress(snapshot, module) {
        requireObject(snapshot, "TestModuleProgress");
        if (typeof snapshot.RunId !== "string" || !snapshot.RunId || typeof snapshot.IsFinal !== "boolean") {
            throw new Error(`${module.name} 缺少本轮运行标识或终态`);
        }
        for (const key of ["Executed", "Total", "Passed", "Failed"]) {
            if (!Number.isInteger(snapshot[key]) || snapshot[key] < 0) {
                throw new Error(`${module.name} 进度计数无效：${key}`);
            }
        }
        if (snapshot.Total !== module.count || snapshot.Executed > module.count
                || snapshot.Passed + snapshot.Failed > snapshot.Executed) {
            throw new Error(`${module.name} 用例计数与单轮范围不符，拒绝旧循环或重复执行`);
        }
        return snapshot;
    }

    run(target, module, onSnapshot, targetNumber, onCollected) {
        if (this.modules.get(module.id) !== target.moduleName || !this.measurementRequested) {
            throw new Error(`${target.name} 尚未配置或测量未启动`);
        }
        const previous = this.call("TestModuleProgress", [module.name]);
        if (previous && previous.State !== "Stopped") {
            throw new Error(`${module.name} 启动前状态不是 Stopped，拒绝重复启动`);
        }
        const oldRunId = previous && previous.RunId;
        // 先记录启动意图，超时仍由收尾查询并停止，绝不重发 start。
        this.inFlight = {module, target, targetNumber, oldRunId, runId: null};
        try {
            this.call("TestModuleControl", [module.name, "start", SDK_CONTROL_SECONDS]);
        } catch (error) {
            // SDK 的控制确认有硬上限，已执行的命令只读进度确认，绝不再次启动。
            if (error?.sdkMessage !== CONTROL_PENDING) { throw error; }
            this.task.warning(`${module.name} 启动确认尚未返回，继续查询本轮 RunId，不重发启动`);
        }
        const first = this.wait(() => this.call("TestModuleProgress", [module.name]), value => {
            if (value === null) { return false; }
            requireObject(value, "TestModuleProgress");
            if (value.RunId === null && value.State === "Stopped") { return false; }
            if (typeof value.RunId !== "string" || !value.RunId) {
                throw new Error(`${module.name} 运行标识无效`);
            }
            return value.RunId !== oldRunId;
        }, `${module.name} 本轮 RunId`);
        this.inFlight.runId = first.RunId;
        const read = () => {
            const snapshot = this.validateProgress(this.call("TestModuleProgress", [module.name]), module);
            if (snapshot.RunId !== this.inFlight.runId) {
                throw new Error(`${module.name} RunId 被其他执行替换，停止后续目标`);
            }
            onSnapshot(snapshot);
            return snapshot;
        };
        let snapshot = this.validateProgress(first, module);
        onSnapshot(snapshot);
        if (!snapshot.IsFinal) {
            snapshot = this.wait(read, (value) => value.IsFinal, `${module.name} 测试结束`);
        }
        const finalResult = snapshot.Result;
        const reportDone = value => {
            if (!value.IsFinal || value.Result !== finalResult) {
                throw new Error(`${module.name} 本轮终态发生不一致变化`);
            }
            if (["Ready", "Failed", "Unavailable"].includes(value.ReportState)) { return true; }
            if (!["None", "Pending", "Generating"].includes(value.ReportState)) {
                throw new Error(`${module.name} 报告状态无效：${value.ReportState}`);
            }
            return false;
        };
        if (!reportDone(snapshot)) { snapshot = this.wait(read, reportDone, `${module.name} 本轮报告生成`); }
        if (snapshot.ReportState === "Ready") {
            if (typeof snapshot.ReportPath !== "string" || !snapshot.ReportPath) {
                throw new Error(`${module.name} 本轮报告路径无效`);
            }
            this.inFlight = null;
            this.native.collect(target, snapshot.ReportPath, targetNumber);
            onCollected();
        } else {
            this.inFlight = null;
            throw new Error(`${module.name} 本轮报告不可用：${snapshot.ReportState}`);
        }
        if (snapshot.Result !== "Passed" || snapshot.EndReason !== "Completed"
                || snapshot.Executed !== module.count || snapshot.Failed !== 0
                || snapshot.Passed !== module.count) {
            throw new Error(`${module.name} 测试未通过：${snapshot.Result} / ${snapshot.EndReason}`);
        }
        return snapshot;
    }

    cleanup(onSnapshot = () => {}) {
        this.cleaning = true;
        const errors = [];
        const attempt = (description, operation) => {
            try { return operation(); }
            catch (error) { errors.push(`${description}：${error.message || error}`); return null; }
        };
        const ensureConnection = () => {
            if (this.rpc.handle === null) {
                try {
                    this.rpc.open(3000);
                    this.verify(this.rpc.call("ApplicationStatus"));
                } catch (error) { this.rpc.close(); throw error; }
            }
        };
        try {
            if (this.claimed) {
                // 新连接隔离迟到响应，再次核验 PID、程序路径和启动时间。
                if (this.rpc) { this.rpc.close(); }
                this.rpc = this.rpcFactory();
                const verified = attempt("重新核验工具进程", () => {
                    this.rpc.open(3000);
                    this.verify(this.rpc.call("ApplicationStatus"));
                    return true;
                });
                if (verified) {
                    if (this.inFlight) {
                        const active = this.inFlight;
                        attempt("停止本轮测试模块", () => {
                            let snapshot = this.call("TestModuleProgress", [active.module.name]);
                            if (snapshot && snapshot.RunId && snapshot.RunId !== active.oldRunId
                                    && (!active.runId || snapshot.RunId === active.runId)) {
                                this.validateProgress(snapshot, active.module);
                                const runId = snapshot.RunId;
                                onSnapshot(active.target.name, snapshot, active.targetNumber);
                                if (!snapshot.IsFinal) {
                                    this.call("TestModuleControl", [active.module.name, "stop", 20]);
                                    snapshot = this.call("TestModuleProgress", [active.module.name]);
                                    if (snapshot.RunId !== runId) { throw new Error("停止后的 RunId 已变化"); }
                                    this.validateProgress(snapshot, active.module);
                                    onSnapshot(active.target.name, snapshot, active.targetNumber);
                                }
                            }
                        });
                    }
                    if (this.measurementRequested) {
                        attempt("停止测量并销毁实验", () => {
                            ensureConnection();
                            this.stopMeasurement();
                        });
                    }
                    attempt("关闭本次软件", () => {
                        ensureConnection();
                        const response = this.call("ExitApplication");
                        if (!response || response.ProcessId !== this.identity.pid) {
                            throw new Error("ExitApplication 未返回本次进程 PID");
                        }
                        this.rpc.close();
                        this.native.waitExited(this.identity);
                    });
                }
            }
        } finally {
            if (this.rpc) { this.rpc.close(); }
            attempt("回收本次启动的进程", () => this.native.finish(this.process));
            this.process = null;
            this.claimed = false;
        }
        if (errors.length) { throw new Error(errors.join("；")); }
    }
}
