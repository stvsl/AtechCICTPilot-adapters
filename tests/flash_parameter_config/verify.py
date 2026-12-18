"""核对样例工程输出；依次传入原工程目录、素材目录、参数包、产物目录。"""
import io
import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from zipfile import ZipFile


def fields(book):
    strings = ["".join(si.itertext()) for si in ET.fromstring(book.read("xl/sharedStrings.xml"))] if "xl/sharedStrings.xml" in book.namelist() else []
    values, paths = {}, set()
    links = {rel.get("Id"): rel.get("Target") for rel in ET.fromstring(book.read("xl/_rels/workbook.xml.rels"))}
    for tab in ET.fromstring(book.read("xl/workbook.xml")).findall(".//{*}sheet"):
        name = tab.get("name")
        if name == "DIDDatasheet":
            name = "DIDData"
        if name not in ("General", "Special", "DIDData", "FlashPath"):
            continue
        target = links[tab.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")]
        path = target.lstrip("/") if target.startswith("/") else "xl/" + target
        paths.add(path)
        values[name] = {}
        sheet = ET.fromstring(book.read(path))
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
                values[name][cells["B"]] = cells.get("C")
    return values, paths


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
        assert (artifacts / "BootloaderTest.xlsx").read_bytes() == result.read(prefix + path)
        assert report["workbookAction"] == ("覆盖" if (source / path).exists() else "新增")
        replaced = {"09_FlashFiles/" + item["name"] for item in report["replacements"]}
        for entry in source.rglob("*"):
            name = entry.relative_to(source).as_posix()
            if entry.is_dir():
                assert prefix + name + "/" in result.namelist(), name
            elif name != path and name not in replaced:
                assert entry.read_bytes() == result.read(prefix + name), name
        with ZipFile(io.BytesIO(template)) as old, ZipFile(io.BytesIO(result.read(prefix + path))) as new:
            assert new.testzip() is None and set(new.namelist()) == set(old.namelist())
            before, paths = fields(old)
            after, updated_paths = fields(new)
            assert paths == updated_paths
            assert set(params) == {"General", "Special", "DIDData"}
            for sheet, group in params.items():
                for key, value in group.items():
                    if key not in before.get(sheet, {}):
                        assert key not in after.get(sheet, {}), (sheet, key)
                        continue
                    assert after[sheet][key] == (value if value.strip() else before[sheet][key]), (sheet, key)
                for key in before.get(sheet, {}).keys() - group.keys():
                    assert before[sheet][key] == after[sheet][key], (sheet, key)
            for part in old.namelist():
                if part not in paths:
                    assert old.read(part) == new.read(part), part
        assert len(report["replacements"]) == 5
        generated = {item["slot"] for item in report["replacements"] if "slot" in item}
        assert generated == ({"TAMPER_HW", "TAMPER_SW"} if report["oem"] == "吉利" else set())
        for item in report["replacements"]:
            name = item["name"]
            data = result.read(prefix + "09_FlashFiles/" + name)
            assert len(data) == item["bytes"]
            if "slot" in item:
                assert (artifacts / name).read_bytes() == data
                app, = media.rglob(item["generatedFrom"])
                kind = item["slot"].split("_")[-1]
                assert name == f"{app.stem}_Tamper{kind}.s19"
                original = app.read_bytes().splitlines(keepends=True)
                changed = data.splitlines(keepends=True)
                assert len(original) == len(changed)
                line, = [b for a, b in zip(original, changed) if a != b]
                assert sum(bytes.fromhex(line[2:].decode("ascii"))) % 256 == 255
            else:
                original, = media.rglob(name)
                assert original.read_bytes() == data
            separator = chr(92) * (1 if report["oem"] == "奇瑞" else 2)
            assert after["FlashPath"][item["key"]] == separator.join(["..", "09_FlashFiles", name])
        print(report["oem"], "校验通过：工程其余文件、归档完整性、参数、5 项路径与素材字节、非目标工作簿部件。")


if __name__ == "__main__":
    check(*map(Path, sys.argv[1:]))
