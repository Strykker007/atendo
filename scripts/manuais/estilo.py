# Estilo comum dos manuais em PDF (reportlab + Arial do macOS).
import sys
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import cm
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_LEFT
from reportlab.platypus import (SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle,
                                PageBreak, KeepTogether, ListFlowable, ListItem)
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

F = '/System/Library/Fonts/Supplemental/'
pdfmetrics.registerFont(TTFont('Arial', F + 'Arial.ttf'))
pdfmetrics.registerFont(TTFont('Arial-Bold', F + 'Arial Bold.ttf'))
pdfmetrics.registerFont(TTFont('Arial-Italic', F + 'Arial Italic.ttf'))
pdfmetrics.registerFont(TTFont('Arial-BoldItalic', F + 'Arial Bold Italic.ttf'))
from reportlab.pdfbase.pdfmetrics import registerFontFamily
registerFontFamily('Arial', normal='Arial', bold='Arial-Bold', italic='Arial-Italic', boldItalic='Arial-BoldItalic')

INK = colors.HexColor('#1f2a37')
ACCENT = colors.HexColor('#0f766e')
SOFT = colors.HexColor('#e6f4f1')
GRAY = colors.HexColor('#6b7280')
LINE = colors.HexColor('#d1d5db')
WARN = colors.HexColor('#fff7e6')

body = ParagraphStyle('body', fontName='Arial', fontSize=10.5, leading=15, textColor=INK, spaceAfter=6)
small = ParagraphStyle('small', parent=body, fontSize=9, leading=12.5, textColor=GRAY)
cell = ParagraphStyle('cell', parent=body, fontSize=9.5, leading=13, spaceAfter=0)
cellb = ParagraphStyle('cellb', parent=cell, fontName='Arial-Bold')
h1 = ParagraphStyle('h1', fontName='Arial-Bold', fontSize=17, leading=22, textColor=ACCENT, spaceBefore=4, spaceAfter=10)
h2 = ParagraphStyle('h2', fontName='Arial-Bold', fontSize=12.5, leading=17, textColor=INK, spaceBefore=10, spaceAfter=5)
title = ParagraphStyle('title', fontName='Arial-Bold', fontSize=26, leading=32, textColor=INK, spaceAfter=10)
subtitle = ParagraphStyle('subtitle', fontName='Arial', fontSize=13, leading=19, textColor=GRAY, spaceAfter=24)
mono = ParagraphStyle('mono', parent=body, fontName='Arial', fontSize=9.5, leading=13.5, textColor=INK, spaceAfter=0)

W = A4[0] - 4 * cm

def P(t, s=body): return Paragraph(t, s)

def bullets(items, style=body):
    return ListFlowable([ListItem(P(i, style), leftIndent=12, value='•') for i in items],
                        bulletType='bullet', start='•', leftIndent=12, bulletFontName='Arial', bulletColor=ACCENT, spaceAfter=6)

def steps(items):
    return ListFlowable([ListItem(P(i), leftIndent=16) for i in items], bulletType='1', leftIndent=16,
                        bulletFontName='Arial-Bold', bulletColor=ACCENT, spaceAfter=6)

def box(content, bg=SOFT, label=None):
    rows = []
    if label: rows.append([P(f'<b>{label}</b>', cell)])
    for c in content: rows.append([c if not isinstance(c, str) else P(c, cell)])
    t = Table(rows, colWidths=[W])
    t.setStyle(TableStyle([('BACKGROUND', (0, 0), (-1, -1), bg), ('LEFTPADDING', (0, 0), (-1, -1), 10),
                           ('RIGHTPADDING', (0, 0), (-1, -1), 10), ('TOPPADDING', (0, 0), (-1, -1), 4),
                           ('BOTTOMPADDING', (0, 0), (-1, -1), 4), ('TOPPADDING', (0, 0), (0, 0), 8),
                           ('BOTTOMPADDING', (0, -1), (-1, -1), 8)]))
    return KeepTogether([t, Spacer(1, 8)])

def table(rows, widths, header=True):
    data = [[P(c, cellb if (header and i == 0) else cell) for c in r] for i, r in enumerate(rows)]
    t = Table(data, colWidths=[W * w for w in widths], repeatRows=1 if header else 0)
    st = [('GRID', (0, 0), (-1, -1), 0.5, LINE), ('VALIGN', (0, 0), (-1, -1), 'TOP'),
          ('LEFTPADDING', (0, 0), (-1, -1), 6), ('RIGHTPADDING', (0, 0), (-1, -1), 6),
          ('TOPPADDING', (0, 0), (-1, -1), 4), ('BOTTOMPADDING', (0, 0), (-1, -1), 5)]
    if header: st.append(('BACKGROUND', (0, 0), (-1, 0), SOFT))
    t.setStyle(TableStyle(st))
    return [t, Spacer(1, 10)]

def footer_with(text):
    def footer(c, doc):
        c.saveState()
        c.setFont('Arial', 8.5); c.setFillColor(GRAY)
        c.drawString(2 * cm, 1.2 * cm, text)
        c.drawRightString(A4[0] - 2 * cm, 1.2 * cm, f'{doc.page}')
        c.restoreState()
    return footer
