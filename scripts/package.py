"""Собирает переносимый ZIP из готовой панели и исходников worker."""

import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parents[1]
plugin = root / "plugin"
manifest = json.loads((plugin / "orca-plugin.json").read_text(encoding="utf-8"))
version = manifest["version"]
if version != json.loads((root / "package.json").read_text(encoding="utf-8"))["version"]:
    raise ValueError("Версии плагина и проекта различаются")

files = [plugin / name for name in ("orca-plugin.json", "LICENSE-kaneo", "ui/index.html")]
files.extend(path for path in (plugin / "src").glob("*.ts") if not path.name.endswith(".test.ts"))
files.extend((plugin / "licenses").glob("*-LICENSE"))
for extension in ("js", "css", "woff2", "svg"):
    files.extend((plugin / "ui/assets").glob(f"*.{extension}"))
if plugin / manifest["main"] not in files or not any(path.suffix == ".js" for path in files):
    raise ValueError("Нужны исходники worker и собранная панель")

archive = root / "dist" / f"kaneo-orca-{version}.zip"
archive.parent.mkdir(exist_ok=True)
with ZipFile(archive, "w", compression=ZIP_DEFLATED) as output:
    for path in sorted(files):
        if not path.is_file() or path.resolve() != path:
            raise ValueError(f"Недоступный файл или ссылка: {path.name}")
        entry = ZipInfo(path.relative_to(root).as_posix())
        entry.create_system = 3
        entry.external_attr = 0o100644 << 16
        output.writestr(entry, path.read_bytes(), compress_type=ZIP_DEFLATED)
digest = hashlib.sha256(archive.read_bytes()).hexdigest()
archive.with_suffix(".zip.sha256").write_text(f"{digest}  {archive.name}\n", encoding="ascii")
print(f"{archive.name} · {len(files)} файлов · SHA-256 {digest}")
