"""Pack the explicit Shelfworn build outputs with stable ZIP metadata."""
from hashlib import sha256
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

project = Path(__file__).resolve().parents[1]
stage = project / ".work" / "package"
out = project / "dist" / "shelfworn-antumi.zip"
files = sorted((
    "manifest.json", "main.mjs", "LICENSE", "NOTICE.md", "THREE-LICENSE.txt", "ORCA-NOTICE.md",
    "panel/index.html", "panel/shell.js", "panel/local.css", "panel/now-playing.css", "panel/shelfworn.css",
))
out.parent.mkdir(exist_ok=True)
with ZipFile(out, "w") as archive:
    for name in files:
        archive.writestr(ZipInfo(name), (stage / name).read_bytes(), ZIP_DEFLATED, 9)
data = out.read_bytes()
with ZipFile(out) as archive:
    assert archive.testzip() is None
    frame = sum(i.file_size for i in archive.infolist() if i.filename.startswith("panel/"))
    expanded = sum(i.file_size for i in archive.infolist())
assert len(data) <= 32 * 1024**2 and expanded <= 32 * 1024**2 and frame <= 8 * 1024**2
print(f"{out.name} {len(data)} bytes, {expanded} unpacked, {frame} frame, SHA-256 {sha256(data).hexdigest()}")
