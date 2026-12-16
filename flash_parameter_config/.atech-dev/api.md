# 运行时 API 1.0

本表记录生成工程时的本机能力。目标机器须重新验包和授权。客户端工具模块随运行时提供，不进入插件包。

## @atech/cli

本机可用，Permissions.CLI

~~~
resolveExecutable(id: string): string
run(request: Record<string, any>): Record<string, any>
runElevated(request: Record<string, any>): Record<string, any>
start(request: Record<string, any>): Record<string, any>
openTerminal(request: Record<string, any>): Record<string, any>
wait(handle: any, timeout_ms?: number): Record<string, any>
read(handle: any): Record<string, any>
observe(handle: any): Observation
readSystemEvents(...args: any[]): any
decodeText(data: Uint8Array, encoding?: string): string
terminate(handle: any): void
kill(handle: any): void
release(handle: any): void
isRunning(handle: any): boolean
~~~

## @atech/com

本机不可用，Permissions.COM 对象

~~~
create(...args: any[]): any
getActive(...args: any[]): any
getObject(...args: any[]): any
byRef(...args: any[]): any
registeredLocalServerExecutable(...args: any[]): any
~~~

## @atech/dllnative

本机不可用，无需额外清单权限

~~~
load(...args: any[]): any
listExports(...args: any[]): any
enumerateExports(...args: any[]): any
out(...args: any[]): any
ref(...args: any[]): any
call(...args: any[]): any
close(...args: any[]): any
registerCallback(...args: any[]): any
closeCallback(...args: any[]): any
dispatchCallbacks(...args: any[]): any
~~~

## @atech/dllnet

本机不可用，无需额外清单权限

~~~
load(...args: any[]): any
inspect(...args: any[]): any
call(...args: any[]): any
callObject(...args: any[]): any
new(...args: any[]): any
newObject(...args: any[]): any
objectCall(...args: any[]): any
objectCallObject(...args: any[]): any
get(...args: any[]): any
set(...args: any[]): any
on(...args: any[]): any
off(...args: any[]): any
closeObject(...args: any[]): any
close(...args: any[]): any
dispatchCallbacks(...args: any[]): any
~~~

## @atech/fs

本机可用，无需额外清单权限

~~~
readText(uri: string): string
readBytes(uri: string, length?: number): Uint8Array
writeText(uri: string, text: string, overwrite?: boolean): void
writeBytes(uri: string, data: Uint8Array, overwrite?: boolean): void
exists(uri: string): boolean
copy(source_uri: string, destination_uri: string, overwrite?: boolean): void
move(source_uri: string, destination_uri: string, overwrite?: boolean): void
remove(uri: string, recursive?: boolean): void
mkdir(uri: string): void
list(uri: string, recursive?: boolean): Record<string, any>[]
stat(uri: string): Record<string, any>
nativePath(uri: string): string
uriWithin(root_uri: string, native_path: string): string
extractArchive(source_uri: string, destination_uri: string): void
extractZip(source_uri: string, destination_uri: string): void
~~~

## @atech/ftp

本机可用，Permissions.FTP.Enabled = true

~~~
connect(...args: any[]): any
read(...args: any[]): any
write(...args: any[]): any
list(...args: any[]): any
mkdir(...args: any[]): any
remove(...args: any[]): any
rename(...args: any[]): any
info(...args: any[]): any
close(...args: any[]): any
~~~

## @atech/http

本机可用，Permissions.HTTP.Enabled = true

~~~
request(...args: any[]): any
receive(...args: any[]): any
close(...args: any[]): any
info(...args: any[]): any
~~~

## @atech/ipc

本机可用，Permissions.IPC.Enabled = true

~~~
connect(...args: any[]): any
listen(...args: any[]): any
accept(...args: any[]): any
send(...args: any[]): any
receive(...args: any[]): any
close(...args: any[]): any
info(...args: any[]): any
~~~

## @atech/mqtt

本机可用，Permissions.MQTT

~~~
connect(...args: any[]): any
disconnect(...args: any[]): any
subscribe(...args: any[]): any
unsubscribe(...args: any[]): any
publish(...args: any[]): any
receive(...args: any[]): any
isConnected(...args: any[]): any
info(...args: any[]): any
~~~

## @atech/serial

本机可用，Permissions.Serial.Enabled = true

~~~
open(...args: any[]): any
list(...args: any[]): any
listPorts(...args: any[]): any
read(...args: any[]): any
write(...args: any[]): any
send(...args: any[]): any
receive(...args: any[]): any
close(...args: any[]): any
info(...args: any[]): any
~~~

## @atech/sftp

本机可用，Permissions.SFTP.Enabled = true

~~~
connect(...args: any[]): any
read(...args: any[]): any
write(...args: any[]): any
list(...args: any[]): any
stat(...args: any[]): any
mkdir(...args: any[]): any
remove(...args: any[]): any
rename(...args: any[]): any
info(...args: any[]): any
close(...args: any[]): any
~~~

## @atech/socket

本机可用，Permissions.Socket.Enabled = true

~~~
connect(...args: any[]): any
bind(...args: any[]): any
accept(...args: any[]): any
send(...args: any[]): any
sendTo(...args: any[]): any
receive(...args: any[]): any
close(...args: any[]): any
info(...args: any[]): any
~~~

## @atech/ssh

本机可用，Permissions.SSH.Enabled = true

~~~
connect(...args: any[]): any
exec(...args: any[]): any
info(...args: any[]): any
close(...args: any[]): any
~~~

## @atech/task

本机可用，无需额外清单权限

~~~
sha256(text: string): string
id(): string
nodeId(): string
packageId(): string
packageVersion(): string
requirement(key: string): any
optionalRequirement(key: string): any
device(key: string): any
option(key: string, fallback?: any): any
input(key: string): string | string[] | number | boolean | undefined
addStage(definition: Record<string, any>): void
info(message: string): void
warning(message: string): void
error(message: string): void
progress(value: number): void
scanProgress(update: Record<string, any>): void
publish(id: string, uri: string, name: string, media_type: string, group: string, instance?: string): void
reportResult(result: Record<string, any>): void
isCancelled(): boolean
checkCancelled(): void
resetTimeout(): void
setPauseHandlers(pause: () => void, resume: () => void): void
checkpoint(): number | undefined
delay(milliseconds: number, ignore_cancellation?: boolean): void
monotonicMs(): number
activeTimeMs(): number
sleep(milliseconds: number): void
~~~

## @atech/task/case

本机可用，无需额外清单权限

~~~
publish(tree: Record<string, any>): void
start(caseId: string, options?: Record<string, any>): void
finish(caseId: string, options?: Record<string, any>): void
stats(config_id?: string): Record<string, any>
trees(): Record<string, any>[]
~~~

## @atech/telnet

本机可用，Permissions.Telnet.Enabled = true

~~~
connect(...args: any[]): any
send(...args: any[]): any
receive(...args: any[]): any
info(...args: any[]): any
close(...args: any[]): any
~~~

## @atech/utils/cases.js

客户端随语言运行时提供，客户端提供，无需插件权限清单

~~~
caseIndex(namespace: string): CaseIndex
executionNodes(nodes: any[], selectedPaths: Set<string>, scope?: string): any[]
executionCaseNodeIds(nodes: any[]): string[]
~~~

## @atech/utils/hash.js

客户端随语言运行时提供，客户端提供，无需插件权限清单

~~~
sha256Hex(bytes: Uint8Array | ArrayBuffer): string
~~~

## @atech/utils/input.js

客户端随语言运行时提供，客户端提供，无需插件权限清单

~~~
requiredChoices(key: string, allowed: string[], normalize?: (value: string) => string): string[]
~~~

## @atech/utils/progress.js

客户端随语言运行时提供，客户端提供，无需插件权限清单

~~~
progressInRange(start: number, end: number, completed: number, total: number, batch?: number, batches?: number): number
~~~

## @atech/utils/results.js

客户端随语言运行时提供，客户端提供，无需插件权限清单

~~~
class CaseResults { constructor(detailLimit?: number); start(configId: string, caseId: string, name?: string): void; finish(configId: string, caseId: string, name: string, result: string, message?: string, casePath?: string[]): boolean; summary: { total: number; passed: number; failed: number; cases: any[] } }
~~~

## @atech/utils/time.js

客户端随语言运行时提供，客户端提供，无需插件权限清单

~~~
deadline(timeoutMs: number, now?: () => number): Deadline
~~~

## @atech/utils/wait.js

客户端随语言运行时提供，客户端提供，无需插件权限清单

~~~
errorMessage(error: unknown): string
class Poller { constructor(options?: Record<string, any>); until(read: () => any, options?: Record<string, any>): any; tryUntil(read: () => any, options?: Record<string, any>): any; delay(milliseconds: number): void }
class WaitTimeoutError extends Error { code: string }
~~~

## @atech/websocket

本机可用，Permissions.WebSocket.Enabled = true

~~~
connect(...args: any[]): any
sendText(...args: any[]): any
sendBinary(...args: any[]): any
receive(...args: any[]): any
close(...args: any[]): any
info(...args: any[]): any
~~~
