import verovio, cairosvg, io, re
from pypdf import PdfWriter, PdfReader
tunes = [
"""X:1
T:Ode to Joy
C:Ludwig van Beethoven (1824)
M:4/4
L:1/4
Q:1/4=100
K:G
B B c d | d c B A | G G A B | B3/2 A/ A2 |
B B c d | d c B A | G G A B | A3/2 G/ G2 |
A A B G | A B/c/ B G | A B/c/ B A | G A D2 |
B B c d | d c B A | G G A B | A3/2 G/ G2 |]
""",
"""X:2
T:Twinkle, Twinkle, Little Star
C:Traditional (French, 1761)
M:4/4
L:1/4
Q:1/4=96
K:C
C C G G | A A G2 | F F E E | D D C2 |
G G F F | E E D2 | G G F F | E E D2 |
C C G G | A A G2 | F F E E | D D C2 |]
""",
"""X:3
T:Frère Jacques
C:Traditional (French)
M:4/4
L:1/4
Q:1/4=108
K:F
F G A F | F G A F | A B c2 | A B c2 |
c/d/ c/B/ A F | c/d/ c/B/ A F | F C F2 | F C F2 |]
""",
]
w = PdfWriter()
for abc in tunes:
    tk = verovio.toolkit()
    tk.setOptions({'pageWidth': 1300, 'pageHeight': 1683, 'pageMarginTop': 230, 'pageMarginBottom': 90, 'pageMarginLeft': 90, 'pageMarginRight': 90,
                   'scale': 100, 'adjustPageHeight': False, 'header': 'none', 'footer': 'none', 'spacingSystem': 12, 'breaks': 'line'})
    tk.loadData(abc)
    svg = tk.renderToSVG(1)
    pdf = cairosvg.svg2pdf(bytestring=svg.encode(), output_width=816, output_height=1056)
    page = PdfReader(io.BytesIO(pdf)).pages[0]
    t = re.search(r'^T:(.*)$', abc, re.M).group(1); c = re.search(r'^C:(.*)$', abc, re.M).group(1)
    from reportlab.pdfgen import canvas
    from reportlab.pdfbase import pdfmetrics
    b = io.BytesIO(); cv = canvas.Canvas(b, pagesize=(612, 792))
    cv.setFont('Times-Bold', 26); cv.drawCentredString(306, 720, t)
    cv.setFont('Times-Italic', 13); cv.drawRightString(560, 690, c)
    cv.setFont('Helvetica', 9); cv.setFillGray(0.45); cv.drawCentredString(306, 36, 'MusicStand practice piece · public domain')
    cv.save(); page.merge_page(PdfReader(io.BytesIO(b.getvalue())).pages[0])
    w.add_page(page)
w.add_metadata({'/Title': 'Practice Piece'})
w.write('practice.pdf')
