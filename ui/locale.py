"""Embed the UI translations in the offline viewer before packing examples."""

import json
from pathlib import Path
import sys

UI = Path(__file__).resolve().parent
sys.path.insert(0, str(UI.parent))
from bridge import atomic


def embed(template, start, content):
    if template.count(start) != 1 or "</script" in content.lower():
        raise ValueError(f"Invalid script block {start}")
    before, _, rest = template.partition(start)
    _, end, after = rest.partition("</script>")
    if not end:
        raise ValueError(f"Missing closing tag for {start}")
    return before + start + content + end + after


if __name__ == "__main__":
    index = UI.parent / "index.html"
    template = index.read_text(encoding="utf-8")
    words = json.loads((UI / "english.json").read_text(encoding="utf-8"))
    data = json.dumps(words, separators=(",", ":"), ensure_ascii=False).replace("<", "\\u003c")
    script = (UI / "locale.js").read_text(encoding="utf-8")
    updated = embed(template, '<script id="atlas-english" type="application/json">', data)
    updated = embed(updated, '<script id="atlas-language">', script)
    if updated != template:
        atomic(index, updated)
