"""VCarDAS 测试专用 WebSocket 服务。只绑定回环地址，不连接外部服务。"""

import argparse
import json
from contextlib import contextmanager
from threading import Lock, Thread

from websockets.exceptions import ConnectionClosed
from websockets.sync.server import serve

from model import Das, FAULTS
from user_files import require


def listen(das, port=0, trace=False):
    require(port != 8777, "请勿占用真实 DAS 默认端口")
    lock = Lock()

    def handle(ws):
        try:
            for text in ws:
                # 只串行修改同一份工程状态；连接断开不会撤销已经执行的命令。
                with lock:
                    method = None
                    drop = False
                    try:
                        require(isinstance(text, str), "只接受文本请求")
                        request = json.loads(text)
                        require(isinstance(request, dict), "请求必须是对象")
                        method = request["MethodName"]
                        args = request["Parameters"]
                        result = das.call(method, args)
                        drop = (method == "TestModuleControl" and args[1] == "start"
                                and das.inject("drop-start", args[0]))
                        response = dict(Success=True, Result=result, Warnings=[])
                    except (KeyError, ValueError, TypeError, AttributeError, OSError) as exc:
                        response = dict(Success=False, Error=str(exc), Warnings=[])
                    if trace:
                        print("[模拟]", repr(method), "断线" if drop else response["Success"], flush=True)
                    payload = json.dumps(response, ensure_ascii=False)
                    exiting = method == "ExitApplication" and response["Success"]
                if drop:
                    ws.close(1011, "simulated lost start reply")
                    return
                if exiting:
                    try:
                        ws.send(payload)
                    finally:
                        server.shutdown()
                    return
                ws.send(payload)
        except ConnectionClosed:
            return

    server = serve(handle, "127.0.0.1", port, origins=[None], compression=None, close_timeout=2)
    return server


@contextmanager
def isolated(das):
    """演示客户端只能拿到本次服务实际分配的临时端口。"""
    with listen(das) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield f"ws://127.0.0.1:{server.socket.getsockname()[1]}/"
        finally:
            server.shutdown()
            thread.join(timeout=5)
            require(not thread.is_alive(), "模拟服务没有退出")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, help="仅允许读取此隔离目录中的文件")
    parser.add_argument("--port", type=int, default=18777)
    parser.add_argument("--fault", choices=FAULTS)
    parser.add_argument("--at", help="仅在指定模块触发，例如 Flash_FR")
    args = parser.parse_args()
    das = Das(args.root, args.fault, args.at)
    with listen(das, args.port, trace=True) as server:
        print(f"[模拟] ws://127.0.0.1:{server.socket.getsockname()[1]}/  报告目录：{das.output}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
