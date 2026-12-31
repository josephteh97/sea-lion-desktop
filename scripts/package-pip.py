"""Builds the pip package of the terminal agent from the compiled app, with the standard library only."""

import base64
import hashlib
import json
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parent.parent
version = json.loads((root / "package.json").read_text("utf-8"))["version"]
info = f"sealion_agent-{version}.dist-info"

files: dict[str, bytes] = {}
for source in sorted((root / "src/pip/sealion_agent").glob("*.py")):
    files[f"sealion_agent/{source.name}"] = source.read_bytes()
for part in ("main", "renderer"):
    for source in sorted((root / "out" / part).rglob("*")):
        # index.js is the desktop app, which needs Electron.
        if source.is_file() and source != root / "out/main/index.js":
            files[f"sealion_agent/app/out/{source.relative_to(root / 'out').as_posix()}"] = source.read_bytes()
if "sealion_agent/app/out/main/cli.js" not in files:
    raise SystemExit('Run "npm run build" first.')
files["sealion_agent/app/package.json"] = b'{"type":"module"}\n'
files[f"{info}/licenses/LICENSE"] = (root / "LICENSE").read_bytes()
files[f"{info}/entry_points.txt"] = b"[console_scripts]\nsealion = sealion_agent:main\n"
files[f"{info}/WHEEL"] = b"Wheel-Version: 1.0\nGenerator: sealion-agent\nRoot-Is-Purelib: true\nTag: py3-none-any\n"
files[f"{info}/METADATA"] = f"""Metadata-Version: 2.4
Name: sealion-agent
Version: {version}
Summary: A coding agent for the terminal, using the SEA-LION API
License-Expression: MIT
License-File: LICENSE
Project-URL: Source, https://github.com/josephteh97/sea-lion-desktop
Requires-Python: >=3.9
Requires-Dist: nodejs-wheel-binaries>=24,<25
Description-Content-Type: text/markdown

{(root / "src/pip/README.md").read_text("utf-8")}""".encode()

record = [
    f"{name},sha256={base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b'=').decode()},{len(data)}"
    for name, data in files.items()
]
files[f"{info}/RECORD"] = "\n".join([*record, f"{info}/RECORD,,", ""]).encode()

release = root / "release"
release.mkdir(exist_ok=True)
target = release / f"sealion_agent-{version}-py3-none-any.whl"
with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as wheel:
    for name, data in files.items():
        entry = zipfile.ZipInfo(name, (2020, 1, 1, 0, 0, 0))
        entry.compress_type = zipfile.ZIP_DEFLATED
        entry.external_attr = 0o644 << 16
        wheel.writestr(entry, data)
print(target)
