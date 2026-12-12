"""Turn the saved Darts1 cell grid back into HTML for the scraper tests."""
from html import escape
from pathlib import Path

FIXTURE = Path(__file__).resolve().parents[1] / "fixtures" / "darts1-ergebnisse-2026-12-12.txt"


def grid(path: Path = FIXTURE) -> list[list[list[str]]]:
    blocks = path.read_text(encoding="utf-8").strip().split("\n\n")
    return [[line.split("|") for line in block.splitlines()] for block in blocks]


def to_html(tables: list[list[list[str]]]) -> str:
    parts = ["<html><body><table><tr><td>Navigation</td></tr></table>"]
    for table in tables:
        parts.append("<table>")
        for row in table:
            parts.append("<tr>" + "".join(f"<td>{escape(cell)}</td>" for cell in row) + "</tr>")
        parts.append("</table>")
    parts.append("</body></html>")
    return "\n".join(parts)
