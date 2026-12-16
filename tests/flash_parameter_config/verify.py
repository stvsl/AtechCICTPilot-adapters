"""核对样例工程输出；依次传入原工程目录、素材目录、参数包、产物目录。"""
import io
import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from zipfile import ZipFile


def fields(book):
    strings = ["".join(si.itertext()) for si in ET.fromstring(book.read("xl/sharedStrings.xml"))] if "xl/sharedStrings.xml" in book.namelist() else []
    values = {}
    for index in (2, 3, 5, 8):
        sheet = ET.fromstring(book.read(f"xl/worksheets/sheet{index}.xml"))
        for row in sheet.findall(".//{*}row"):
            cells = {}
            for cell in row.findall("{*}c"):
                value = cell.findtext("{*}v")
                if cell.get("t") == "s":
                    value = strings[int(value)]
                elif cell.get("t") == "inlineStr":
                    value = "".join(cell.find("{*}is").itertext())
                cells[cell.get("r")[0]] = value
            if cells.get("B"):
                values[cells["B"]] = cells.get("C")
    return values


def check(source, media, config, artifacts):
    report = json.loads((artifacts / "changes.json").read_text(encoding="utf8"))
    with ZipFile(config) as settings:
        params = json.loads(settings.read("config.json"))["values"]
        template = settings.read("template.xlsx")
    with ZipFile(artifacts / "Flash-Configured.zip") as result:
        assert result.testzip() is None
        path = "05_Parameter/03_Excel/BootloaderTest.xlsx"
        assert report["workbook"].endswith(path)
        prefix = report["workbook"][:-len(path)]
        for entry in source.rglob("*"):
            name = entry.relative_to(source).as_posix()
            if entry.is_dir():
                assert prefix + name + "/" in result.namelist(), name
            elif name != path and not name.startswith("09_FlashFiles/"):
                assert entry.read_bytes() == result.read(prefix + name), name
        with ZipFile(io.BytesIO(template)) as old, ZipFile(io.BytesIO(result.read(prefix + path))) as new:
            assert new.testzip() is None and set(new.namelist()) == set(old.namelist())
            before, after = fields(old), fields(new)
            for key, value in params.items():
                assert after[key] == (value if value.strip() else before[key]), key
            for part in old.namelist():
                if part not in {f"xl/worksheets/sheet{i}.xml" for i in (2, 3, 5, 8)}:
                    assert old.read(part) == new.read(part), part
        assert len(report["replacements"]) == 5
        for item in report["replacements"]:
            name = item["name"]
            original, = media.rglob(name)
            assert original.read_bytes() == result.read(prefix + "09_FlashFiles/" + name)
            separator = chr(92) * (1 if report["oem"] == "奇瑞" else 2)
            assert after[item["key"]] == separator.join(["..", "09_FlashFiles", name])
        print(report["oem"], "校验通过：工程其余文件、归档完整性、参数、5 项路径与素材字节、非目标工作簿部件。")


if __name__ == "__main__":
    check(*map(Path, sys.argv[1:]))
