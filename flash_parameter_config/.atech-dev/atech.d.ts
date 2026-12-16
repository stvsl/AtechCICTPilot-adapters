declare module "@atech/cli" {
  export interface Observation {
    standardOutput: Uint8Array;
    standardError: Uint8Array;
    running: boolean;
    result: { pid: number; exitCode: number; crashed: boolean; durationMs: number } | null;
  }
  export function resolveExecutable(id: string): string;
  export function run(request: Record<string, any>): Record<string, any>;
  export function runElevated(request: Record<string, any>): Record<string, any>;
  export function start(request: Record<string, any>): Record<string, any>;
  export function openTerminal(request: Record<string, any>): Record<string, any>;
  export function wait(handle: any, timeout_ms?: number): Record<string, any>;
  export function read(handle: any): Record<string, any>;
  export function observe(handle: any): Observation;
  export function readSystemEvents(...args: any[]): any;
  export function decodeText(data: Uint8Array, encoding?: string): string;
  export function terminate(handle: any): void;
  export function kill(handle: any): void;
  export function release(handle: any): void;
  export function isRunning(handle: any): boolean;
}
declare module "@atech/com" {
  export function create(...args: any[]): any;
  export function getActive(...args: any[]): any;
  export function getObject(...args: any[]): any;
  export function byRef(...args: any[]): any;
  export function registeredLocalServerExecutable(...args: any[]): any;
}
declare module "@atech/dllnative" {
  export function load(...args: any[]): any;
  export function listExports(...args: any[]): any;
  export function enumerateExports(...args: any[]): any;
  export function out(...args: any[]): any;
  export function ref(...args: any[]): any;
  export function call(...args: any[]): any;
  export function close(...args: any[]): any;
  export function registerCallback(...args: any[]): any;
  export function closeCallback(...args: any[]): any;
  export function dispatchCallbacks(...args: any[]): any;
}
declare module "@atech/dllnet" {
  export function load(...args: any[]): any;
  export function inspect(...args: any[]): any;
  export function call(...args: any[]): any;
  export function callObject(...args: any[]): any;
  function construct(...args: any[]): any;
  export { construct as new };
  export function newObject(...args: any[]): any;
  export function objectCall(...args: any[]): any;
  export function objectCallObject(...args: any[]): any;
  export function get(...args: any[]): any;
  export function set(...args: any[]): any;
  export function on(...args: any[]): any;
  export function off(...args: any[]): any;
  export function closeObject(...args: any[]): any;
  export function close(...args: any[]): any;
  export function dispatchCallbacks(...args: any[]): any;
}
declare module "@atech/fs" {
  export function readText(uri: string): string;
  export function readBytes(uri: string, length?: number): Uint8Array;
  export function writeText(uri: string, text: string, overwrite?: boolean): void;
  export function writeBytes(uri: string, data: Uint8Array, overwrite?: boolean): void;
  export function exists(uri: string): boolean;
  export function copy(source_uri: string, destination_uri: string, overwrite?: boolean): void;
  export function move(source_uri: string, destination_uri: string, overwrite?: boolean): void;
  export function remove(uri: string, recursive?: boolean): void;
  export function mkdir(uri: string): void;
  export function list(uri: string, recursive?: boolean): Record<string, any>[];
  export function stat(uri: string): Record<string, any>;
  export function nativePath(uri: string): string;
  export function uriWithin(root_uri: string, native_path: string): string;
  export function extractArchive(source_uri: string, destination_uri: string): void;
  export function extractZip(source_uri: string, destination_uri: string): void;
}
declare module "@atech/ftp" {
  export function connect(...args: any[]): any;
  export function read(...args: any[]): any;
  export function write(...args: any[]): any;
  export function list(...args: any[]): any;
  export function mkdir(...args: any[]): any;
  export function remove(...args: any[]): any;
  export function rename(...args: any[]): any;
  export function info(...args: any[]): any;
  export function close(...args: any[]): any;
}
declare module "@atech/http" {
  export function request(...args: any[]): any;
  export function receive(...args: any[]): any;
  export function close(...args: any[]): any;
  export function info(...args: any[]): any;
}
declare module "@atech/ipc" {
  export function connect(...args: any[]): any;
  export function listen(...args: any[]): any;
  export function accept(...args: any[]): any;
  export function send(...args: any[]): any;
  export function receive(...args: any[]): any;
  export function close(...args: any[]): any;
  export function info(...args: any[]): any;
}
declare module "@atech/mqtt" {
  export function connect(...args: any[]): any;
  export function disconnect(...args: any[]): any;
  export function subscribe(...args: any[]): any;
  export function unsubscribe(...args: any[]): any;
  export function publish(...args: any[]): any;
  export function receive(...args: any[]): any;
  export function isConnected(...args: any[]): any;
  export function info(...args: any[]): any;
}
declare module "@atech/serial" {
  export function open(...args: any[]): any;
  export function list(...args: any[]): any;
  export function listPorts(...args: any[]): any;
  export function read(...args: any[]): any;
  export function write(...args: any[]): any;
  export function send(...args: any[]): any;
  export function receive(...args: any[]): any;
  export function close(...args: any[]): any;
  export function info(...args: any[]): any;
}
declare module "@atech/sftp" {
  export function connect(...args: any[]): any;
  export function read(...args: any[]): any;
  export function write(...args: any[]): any;
  export function list(...args: any[]): any;
  export function stat(...args: any[]): any;
  export function mkdir(...args: any[]): any;
  export function remove(...args: any[]): any;
  export function rename(...args: any[]): any;
  export function info(...args: any[]): any;
  export function close(...args: any[]): any;
}
declare module "@atech/socket" {
  export function connect(...args: any[]): any;
  export function bind(...args: any[]): any;
  export function accept(...args: any[]): any;
  export function send(...args: any[]): any;
  export function sendTo(...args: any[]): any;
  export function receive(...args: any[]): any;
  export function close(...args: any[]): any;
  export function info(...args: any[]): any;
}
declare module "@atech/ssh" {
  export function connect(...args: any[]): any;
  export function exec(...args: any[]): any;
  export function info(...args: any[]): any;
  export function close(...args: any[]): any;
}
declare module "@atech/task" {
  export function sha256(text: string): string;
  export function id(): string;
  export function nodeId(): string;
  export function packageId(): string;
  export function packageVersion(): string;
  export function requirement(key: string): any;
  export function optionalRequirement(key: string): any;
  export function device(key: string): any;
  export function option(key: string, fallback?: any): any;
  export function input(key: string): string | string[] | number | boolean | undefined;
  export function addStage(definition: Record<string, any>): void;
  export function info(message: string): void;
  export function warning(message: string): void;
  export function error(message: string): void;
  export function progress(value: number): void;
  export function scanProgress(update: Record<string, any>): void;
  export function publish(id: string, uri: string, name: string, media_type: string, group: string, instance?: string): void;
  export function reportResult(result: Record<string, any>): void;
  export function isCancelled(): boolean;
  export function checkCancelled(): void;
  export function resetTimeout(): void;
  export function setPauseHandlers(pause: () => void, resume: () => void): void;
  export function checkpoint(): number | undefined;
  export function delay(milliseconds: number, ignore_cancellation?: boolean): void;
  export function monotonicMs(): number;
  export function activeTimeMs(): number;
  export function sleep(milliseconds: number): void;
}
declare module "@atech/task/case" {
  export function publish(tree: Record<string, any>): void;
  export function start(caseId: string, options?: Record<string, any>): void;
  export function finish(caseId: string, options?: Record<string, any>): void;
  export function stats(config_id?: string): Record<string, any>;
  export function trees(): Record<string, any>[];
}
declare module "@atech/telnet" {
  export function connect(...args: any[]): any;
  export function send(...args: any[]): any;
  export function receive(...args: any[]): any;
  export function info(...args: any[]): any;
  export function close(...args: any[]): any;
}
declare module "@atech/utils/cases.js" {
  export function caseIndex(namespace: string): CaseIndex;
  export function executionNodes(nodes: any[], selectedPaths: Set<string>, scope?: string): any[];
  export function executionCaseNodeIds(nodes: any[]): string[];
}
declare module "@atech/utils/hash.js" {
  export function sha256Hex(bytes: Uint8Array | ArrayBuffer): string;
}
declare module "@atech/utils/input.js" {
  export function requiredChoices(key: string, allowed: string[], normalize?: (value: string) => string): string[];
}
declare module "@atech/utils/progress.js" {
  export function progressInRange(start: number, end: number, completed: number, total: number, batch?: number, batches?: number): number;
}
declare module "@atech/utils/results.js" {
  export class CaseResults { constructor(detailLimit?: number); start(configId: string, caseId: string, name?: string): void; finish(configId: string, caseId: string, name: string, result: string, message?: string, casePath?: string[]): boolean; summary: { total: number; passed: number; failed: number; cases: any[] } };
}
declare module "@atech/utils/time.js" {
  export function deadline(timeoutMs: number, now?: () => number): Deadline;
}
declare module "@atech/utils/wait.js" {
  export function errorMessage(error: unknown): string;
  export class Poller { constructor(options?: Record<string, any>); until(read: () => any, options?: Record<string, any>): any; tryUntil(read: () => any, options?: Record<string, any>): any; delay(milliseconds: number): void };
  export class WaitTimeoutError extends Error { code: string };
}
declare module "@atech/websocket" {
  export function connect(...args: any[]): any;
  export function sendText(...args: any[]): any;
  export function sendBinary(...args: any[]): any;
  export function receive(...args: any[]): any;
  export function close(...args: any[]): any;
  export function info(...args: any[]): any;
}
