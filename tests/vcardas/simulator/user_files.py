"""用户文件的虚拟登记表。只记录源路径与副本元数据，永不修改或删除输入文件。"""

from dataclasses import dataclass
from pathlib import Path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def relative(value):
    parts = value.replace("\\", "/").split("/")
    for part in parts:
        require(part.strip() and not part.endswith((".", " "))
                and not any(c in part for c in '<>:"|?*\0'), "无效的用户文件相对路径")
    return "/".join(parts)


@dataclass
class Copy:
    source: Path
    size: int
    modified: int

    @classmethod
    def snapshot(cls, path):
        stat = path.stat()
        return cls(path, stat.st_size, stat.st_mtime_ns)


class UserFiles:
    def __init__(self, resolve):
        self.resolve = resolve
        self.entries: dict[str, Copy | None] = {}

    def lookup(self, path):
        key = relative(path).casefold()
        return next((name for name in self.entries if name.casefold() == key), None)

    def folder(self, path):
        if not path:
            return ""
        name = self.lookup(path)
        require(name and self.entries[name] is None, "用户文件目录不存在")
        return name + "/"

    def list(self):
        rows = []
        for name, item in self.entries.items():
            exists = False
            if item:
                try:
                    exists = self.resolve(str(item.source)) == item.source
                except (OSError, ValueError):
                    pass
            rows.append(dict(RelativePath=name, IsFolder=item is None,
                             SourcePath=str(item.source) if item else None, SourceExists=exists))
        return rows

    def add(self, source, folder=""):
        path = self.resolve(source)
        name = self.folder(folder) + relative(path.name)
        key = self.lookup(name) or name
        require(key not in self.entries or self.entries[key], "目标是目录")
        self.entries[key] = Copy.snapshot(path)

    def sync(self, path, *, force=False):
        key = self.lookup(path)
        item = self.entries.get(key)
        require(item, "未登记该文件")
        current = Copy.snapshot(self.resolve(str(item.source)))
        if force or current.size < 10 * 1024 * 1024 or current != item:
            self.entries[key] = current

    def sync_all(self):
        failed = []
        for name, item in self.entries.items():
            if item:
                try:
                    self.sync(name)
                except (OSError, ValueError):
                    failed.append(name)
        require(not failed, "部分文件同步失败：" + ", ".join(failed))

    def create(self, path):
        parent, _, leaf = relative(path).rpartition("/")
        require(not self.lookup(path), "用户文件或目录已存在")
        self.entries[self.folder(parent) + leaf] = None

    def rename(self, path, new_name):
        key = self.lookup(path)
        require(key and self.entries[key] is None, "只能重命名已有目录")
        require("/" not in relative(new_name), "新目录名只能有一级")
        dest = key.rpartition("/")[0]
        dest = self.folder(dest) + new_name
        require(self.lookup(dest) in (None, key), "名称冲突")
        self.entries = {dest + k[len(key):] if k == key or k.startswith(key + "/") else k: v
                        for k, v in self.entries.items()}

    def delete(self, path):
        key = self.lookup(path)
        require(key, "用户文件或目录不存在")
        self.entries = {k: v for k, v in self.entries.items()
                        if k != key and not k.startswith(key + "/")}
