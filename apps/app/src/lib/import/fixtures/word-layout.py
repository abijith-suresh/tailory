"""Writes word-layout.docx: layouts from Word resume templates, in Word's markup.

No copy of Word made this file. Run `python3 word-layout.py` in this folder to write it again.
"""

import zipfile
from xml.sax.saxutils import escape

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG = "http://schemas.openxmlformats.org/package/2006"


def run(text):
    parts = []
    for i, line in enumerate(text.split("\n")):
        if i:
            parts.append("<w:br/>")
        for j, cell in enumerate(line.split("\t")):
            if j:
                parts.append("<w:tab/>")
            parts.append(f'<w:t xml:space="preserve">{escape(cell)}</w:t>')
    return f"<w:r>{''.join(parts)}</w:r>"


def p(text="", style=None, bullet=False, inner=None):
    props = f'<w:pStyle w:val="{style}"/>' if style else ""
    if bullet:
        props += '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'
    content = inner if inner is not None else (run(text) if text else "")
    return f"<w:p><w:pPr>{props}</w:pPr>{content}</w:p>"


def link(rel, text):
    return f'<w:hyperlink r:id="{rel}">{run(text)}</w:hyperlink>'


def row(*cells):
    return "<w:tr>" + "".join(f"<w:tc>{cell}</w:tc>" for cell in cells) + "</w:tr>"


body = "".join(
    [
        p("Maya Fernandes", "Title"),
        p("Senior Engineer"),
        p(inner=run("maya@example.com | ") + link("rId10", "LinkedIn")),
        p("Experience", "Heading1"),
        p("Senior Engineer — Acme Corp\tMar 2022 - Present", "Heading2"),
        p("Owned the payments platform."),
        p("Cut checkout latency by 40 percent.", bullet=True),
        p("Led a team of six engineers.", bullet=True),
        p("Built the design system.", bullet=True),
        p(),
        p("Engineer — Globex\t2019 - 2022", "Heading2"),
        p("Shipped the first\nmobile app.", bullet=True),
        p("Education", "Heading1"),
        "<w:tbl><w:tblPr/><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>"
        + row(p("University of Porto\nBSc Computer Science"), p("2014 - 2017"))
        + "</w:tbl>",
        p("Skills", "Heading1"),
        p("Languages:\tTypeScript, Go"),
    ]
)

numbering = (
    f'<w:numbering xmlns:w="{W}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0">'
    '<w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum>'
    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>'
)
styles = f'<w:styles xmlns:w="{W}">' + "".join(
    f'<w:style w:type="paragraph" w:styleId="{key}"><w:name w:val="{name}"/></w:style>'
    for key, name in [("Title", "Title"), ("Heading1", "heading 1"), ("Heading2", "heading 2")]
) + "</w:styles>"

files = {
    "[Content_Types].xml": f'<Types xmlns="{PKG}/content-types">'
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Default Extension="xml" ContentType="application/xml"/>'
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    "</Types>",
    "_rels/.rels": f'<Relationships xmlns="{PKG}/relationships">'
    f'<Relationship Id="rId1" Type="{R}/officeDocument" Target="word/document.xml"/></Relationships>',
    "word/_rels/document.xml.rels": f'<Relationships xmlns="{PKG}/relationships">'
    f'<Relationship Id="rId1" Type="{R}/styles" Target="styles.xml"/>'
    f'<Relationship Id="rId2" Type="{R}/numbering" Target="numbering.xml"/>'
    f'<Relationship Id="rId10" Type="{R}/hyperlink" Target="https://linkedin.com/in/maya" TargetMode="External"/>'
    "</Relationships>",
    "word/document.xml": f'<w:document xmlns:w="{W}" xmlns:r="{R}"><w:body>{body}</w:body></w:document>',
    "word/styles.xml": styles,
    "word/numbering.xml": numbering,
}

with zipfile.ZipFile("word-layout.docx", "w", zipfile.ZIP_DEFLATED) as out:
    for name, xml in files.items():
        info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        out.writestr(info, '<?xml version="1.0" encoding="UTF-8"?>' + xml)
