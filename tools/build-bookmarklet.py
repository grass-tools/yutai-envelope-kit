"""tools/mf-copy-stocks.js（正本）から、ブックマーク登録用の1行を作り、クリップボードにも写す。
使い方：python3 tools/build-bookmarklet.py"""
import pathlib, re, subprocess, urllib.parse

here = pathlib.Path(__file__).parent
src = (here / "mf-copy-stocks.js").read_text(encoding="utf-8")
code = "\n".join(l for l in src.splitlines() if not l.strip().startswith("//"))
code = re.sub(r"\s*\n\s*", " ", code).strip()
line = "javascript:" + urllib.parse.quote(code, safe="()';,=!*/:{}[]<>.+-?&|\\\"")
(here / "mf-copy-stocks.bookmarklet.txt").write_text(line, encoding="utf-8")
subprocess.run(["pbcopy"], input=line.encode("utf-8"), check=True)
print(f"作りました（{len(line)}文字）。クリップボードに写したので、ブックマークのURL欄に貼ってください。")
