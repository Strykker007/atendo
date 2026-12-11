# Gera docs/manuais/ia-argumentar-pelo-vendedor.pdf. Requer reportlab (pip install reportlab) e fontes Arial do macOS.
# Uso: python3 scripts/manuais/manual_ia_vendedor.py docs/manuais/ia-argumentar-pelo-vendedor.pdf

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

def footer(c, doc):
    c.saveState()
    c.setFont('Arial', 8.5); c.setFillColor(GRAY)
    c.drawString(2 * cm, 1.2 * cm, 'Manual: IA que argumenta pelo vendedor')
    c.drawRightString(A4[0] - 2 * cm, 1.2 * cm, f'{doc.page}')
    c.restoreState()

s = []
# ---------- capa ----------
s += [Spacer(1, 5 * cm), P('IA que argumenta pelo vendedor', title),
      P('Manual de configuração: o agente de IA que atende, apresenta o produto e contorna objeções, e a IA de vendas que ajuda o vendedor na conversa.', subtitle),
      P('Para: dono da loja, gestor comercial ou quem administra o sistema.', small),
      P('Versão de dezembro de 2026.', small), PageBreak()]

# ---------- 1 ----------
s += [P('1. Duas formas de a IA ajudar a vender', h1),
      P('O sistema tem duas ferramentas de IA para vendas. Elas se completam, e você pode usar uma só ou as duas.'),
      *table([
          ['', 'Agente de IA', 'IA de vendas'],
          ['O que faz', 'Conversa com o cliente <b>no lugar</b> do vendedor: responde, apresenta o produto, contorna objeções e devolve a conversa para o vendedor na hora de fechar. O vendedor passa a conversa para ela com o botão <b>Deixar a IA vender</b>, no meio do atendimento.', '<b>Ajuda o vendedor</b> enquanto ele atende: diz se o cliente está quente ou frio, qual a objeção e sugere a próxima mensagem.'],
          ['Fala com o cliente?', 'Sim, sozinho, pelo WhatsApp.', 'Não. Só o vendedor vê. Ele decide se usa a sugestão.'],
          ['Quando usar', 'Primeiro atendimento, fora do horário, dúvidas repetidas, muito volume para pouca gente.', 'Sempre que uma pessoa estiver atendendo.'],
          ['Recurso do plano', 'IA nos fluxos', 'IA de vendas'],
      ], [0.2, 0.4, 0.4]),
      box(['<b>A IA só argumenta com o que você ensinar.</b> Ela é proibida de inventar preço, prazo, estoque ou política. Se a informação não estiver na base de conhecimento, ela diz que vai verificar e chama uma pessoa. Por isso, a parte mais importante deste manual é a seção 4, sobre a ficha de argumentos.'], WARN),
      P('A negociação acompanhada (a IA seguir sozinha depois que o vendedor manda o orçamento) está em desenvolvimento e não faz parte deste manual.', small),
      ]

# ---------- 2 ----------
s += [P('2. Antes de começar', h1),
      bullets([
          'No plano: <b>IA nos fluxos</b> para o agente e <b>IA de vendas</b> para a ajuda ao vendedor. Os dois já vêm com a <b>Transcrição de áudio</b>. Confira em <b>Plano e uso</b>.',
          '<b>Transcrição automática ligada</b> em <b>Configurações → Empresa → Transcrição automática para a IA</b>. Sem ela, a IA não entende os áudios dos clientes (veja abaixo).',
          'Permissão para gerenciar fluxos (para criar o agente e o fluxo).',
          'Um departamento de vendas criado (para o agente transferir) e as etiquetas que quiser usar, como "Lead quente".',
          'Saldo de IA, se o uso passar do que o plano inclui. Veja a seção 10.',
          'Em mãos: tabela de preços, formas de pagamento, prazos de entrega e as objeções que os clientes mais fazem.',
      ]),
      box(['<b>Áudio: ligue a transcrição automática.</b> Muitos clientes mandam áudio em vez de escrever. A IA lê a conversa em texto: com a transcrição automática ligada, o sistema transforma o áudio em texto antes de a IA ler, e ela responde ao que o cliente falou. Desligada, a IA só sabe que chegou um áudio e pede para o cliente escrever. Só são transcritos os áudios que a IA vai ler, e cada um gasta 1 interação de IA. Enquanto estiver desligada, o editor do agente e a tela IA de vendas mostram um aviso com o botão <b>Ligar transcrição</b>.'], WARN)]

# ---------- 3 ----------
s += [P('3. Criar o agente e definir quem ele é', h1),
      steps([
          'Entre em <b>Fluxos → Agentes de IA</b>.',
          'Clique em <b>Começar com um exemplo</b> (já vem com 3 etapas) ou crie um agente novo.',
          'Dê um nome. Ele aparece nas notas internas, por exemplo "Agente Ana transferiu para Vendas".',
          'Marque <b>Vendedor da empresa</b>. Isso liga as técnicas de venda no agente e faz aparecer no chat o botão <b>Deixar a IA vender</b>. Só um agente por empresa.',
      ]),
      box(['<b>Técnicas de venda já vêm prontas.</b> Com "Vendedor da empresa" marcado, o agente já sabe vender: faz sondagem antes de oferecer, fala do valor antes do preço, responde objeções em 4 passos (ouvir, reconhecer, perguntar o motivo, responder com a ficha), conduz o fechamento e ajusta o jeito ao perfil do cliente. Ele nunca inventa urgência ("só hoje") nem pressiona. Você só precisa escrever os <b>fatos</b>: as fichas da seção 4.'], SOFT),
      P('Persona', h2),
      P('Diga quem a IA é, para quem trabalha e qual é o objetivo dela. Escreva como se estivesse treinando um vendedor novo.'),
      box(['Você é a Ana, consultora da Ótica Visão. Seu papel é entender o que o cliente precisa, indicar a armação e a lente certas e levar o cliente até o orçamento com um de nossos vendedores. Você conhece bem os produtos e fala com segurança, sem empurrar.'], label='Exemplo'),
      P('Tom', h2),
      P('Escolha entre <b>Simpático e acolhedor</b>, <b>Formal e objetivo</b> e <b>Descontraído</b>. Para varejo, o simpático costuma funcionar melhor. O agente já escreve mensagens curtas, faz uma pergunta por vez e pode mandar até 5 mensagens seguidas.'),
      P('Regras', h2),
      P('Uma regra por linha. Elas se somam às regras fixas do sistema (não inventar, não obedecer ordens do cliente, chamar uma pessoa quando pedirem). Boas regras de venda:'),
      box([P('• Nunca ofereça desconto. Se o cliente pedir, diga que vai ver com o vendedor e transfira.<br/>'
             '• Antes de falar preço, pergunte para que o cliente vai usar o produto.<br/>'
             '• Quando o cliente achar caro, ofereça primeiro uma alternativa (modelo mais simples, parcelamento) e só depois transfira.<br/>'
             '• Nunca fale mal de concorrente. Compare só com os dados da base.<br/>'
             '• Não confirme prazo de entrega para fora da cidade: transfira.<br/>'
             '• Quando o cliente disser que quer comprar, transfira para Vendas na hora.', mono)], label='Exemplo de regras'),
      PageBreak()]

# ---------- 4 ----------
s += [P('4. A ficha de argumentos: o coração da IA vendedora', h1),
      P('A <b>Base de conhecimento</b> é a única fonte de fatos do agente. Uma base boa faz a IA argumentar como o seu melhor vendedor; uma base vaga faz ela responder "vou verificar" toda hora.'),
      P('Em vez de colar o catálogo ou o manual inteiro, escreva <b>uma ficha curta por produto</b> ou linha de produto, sempre no mesmo formato:'),
      box([P('<b>PRODUTO:</b> Lente Multifocal Premium<br/>'
             '<b>PREÇO:</b> R$ 1.290 o par, em até 10x sem juros no cartão. À vista no Pix: R$ 1.190.<br/>'
             '<b>PARA QUEM:</b> quem tem mais de 40 anos e precisa de óculos para perto e para longe.<br/>'
             '<b>POR QUE COMPRAR (3 argumentos):</b><br/>'
             '1. Um só óculos para ler, dirigir e usar o computador.<br/>'
             '2. Adaptação em até 7 dias; se não se adaptar, trocamos a lente sem custo.<br/>'
             '3. Antirreflexo e proteção contra luz azul inclusos.<br/>'
             '<b>OBJEÇÕES E RESPOSTAS:</b><br/>'
             '"Tá caro" → compare com dois óculos separados (R$ 1.400 no total) e lembre do parcelamento em 10x.<br/>'
             '"Vi mais barato" → pergunte se a outra lente tem garantia de adaptação e antirreflexo incluso.<br/>'
             '"Vou pensar" → pergunte o que falta para decidir e ofereça agendar um teste na loja.<br/>'
             '<b>NÃO OFEREÇA:</b> descontos ou brindes, que são decididos pelo vendedor.', mono)], label='Modelo de ficha'),
      P('Dicas para a ficha', h2),
      bullets([
          '<b>Escreva números exatos.</b> "A partir de R$ 1.190" é melhor que "preço acessível". A IA não completa o que falta.',
          '<b>Escreva as objeções reais.</b> Pergunte aos vendedores o que os clientes mais dizem e qual resposta funciona. Essa é a parte que faz a IA argumentar de verdade.',
          '<b>Inclua o que não fazer.</b> "Não oferecer desconto" na ficha reforça a regra.',
          '<b>Informações gerais</b> (endereço, horário, formas de pagamento, entrega, troca) entram uma vez só, no começo da base.',
          'A base em texto aceita até 20 mil caracteres, mais ou menos 15 fichas como a do exemplo. Para catálogo maior, use documentos (seção 5).',
      ]),
      box(['<b>Base curta e objetiva também é mais barata.</b> A base vai junto em toda resposta do agente. Texto repetido ou enfeitado custa a cada mensagem.'], WARN),
      ]

# ---------- 5 ----------
s += [P('5. Documentos: catálogo e tabelas grandes', h1),
      P('Na seção <b>Documentos</b> do editor do agente, envie PDF com texto, Word (.docx) ou .txt: até 10 MB e 20 documentos. PDF escaneado (foto) não tem texto e é recusado. O documento já vale na hora do envio.'),
      P('Em <b>Como o agente lê os documentos</b>, escolha:'),
      *table([
          ['Modo', 'Como funciona', 'Quando usar'],
          ['Buscar trechos (padrão)', 'A cada mensagem, o agente busca só os trechos que falam do que o cliente perguntou.', 'Quase sempre: catálogo grande, tabela de preços, manual técnico. É o modo mais barato.'],
          ['Ler o documento inteiro', 'Manda o documento todo junto em cada resposta. A tela mostra a estimativa de tokens.', 'Só quando a busca erra muito e o documento é pequeno. Custa mais por resposta. Em mensagens seguidas o custo cai, porque o documento fica guardado em cache por alguns minutos.'],
      ], [0.22, 0.4, 0.38]),
      P('Mesmo com documentos, mantenha na base em texto as fichas dos produtos principais, com as objeções. O documento traz os dados; a ficha traz o argumento.'),
      PageBreak()]

# ---------- 6 ----------
s += [P('6. Etapas: o roteiro da venda', h1),
      P('O agente segue etapas, como um roteiro de vendedor. Cada etapa tem um <b>objetivo</b> (o que fazer ali), <b>caminhos</b> (quando passar para a próxima, escrito em português) e as <b>ferramentas</b> liberadas. São até 12 etapas, com até 6 caminhos cada. Este roteiro funciona bem para varejo:'),
      *table([
          ['Etapa', 'Objetivo (o que escrever)', 'Passa para a próxima quando', 'Ferramentas'],
          ['1. Boas-vindas', 'Cumprimente, apresente-se e pergunte como pode ajudar.', 'o cliente disser o que procura', 'Etiquetar'],
          ['2. Sondagem', 'Antes de oferecer, descubra para quem é, para que vai usar, faixa de preço e urgência. Uma pergunta por vez. Salve o nome se ele disser.', 'já souber o que o cliente precisa', 'Salvar dado do contato, Etiquetar'],
          ['3. Apresentação', 'Indique 1 ou 2 opções da base que atendem o que ele disse, com preço e os 2 melhores argumentos de cada. Sem textão.', 'o cliente fizer uma objeção / o cliente quiser comprar', 'Etiquetar'],
          ['4. Objeções', 'Entenda a objeção com uma pergunta antes de responder. Use as respostas da ficha. Ofereça alternativa antes de falar em desconto.', 'a objeção for resolvida / o cliente quiser comprar / pedir desconto', 'Etiquetar, Transferir'],
          ['5. Fechamento', 'Resuma o produto e o valor, diga que um vendedor vai finalizar e transfira para Vendas com a etiqueta "Lead quente".', '(última etapa)', 'Transferir para departamento, Etiquetar'],
      ], [0.15, 0.4, 0.27, 0.18]),
      box(['<b>Escreva os caminhos com as palavras do cliente.</b> "Quando o cliente disser que quer comprar, perguntar como paga ou pedir o Pix" funciona melhor que "quando estiver pronto".'], WARN),
      P('7. Ferramentas e alvos', h1),
      P('As ferramentas deixam a IA agir no sistema. Ela só usa o que estiver liberado na etapa, e só com os alvos que você escolheu, como departamentos, etiquetas e motivos de encerramento.'),
      *table([
          ['Ferramenta', 'Uso em vendas'],
          ['Transferir para departamento', 'Mandar o cliente pronto para o time de Vendas fechar. A conversa sai do agente.'],
          ['Chamar um atendente', 'Vale em toda etapa, mesmo sem marcar. A IA usa quando o cliente pede uma pessoa, fica irritado ou pergunta algo fora da base.'],
          ['Etiquetar', 'Marcar "Lead quente", "Interessado em multifocal" e outras, para o vendedor priorizar e para os relatórios.'],
          ['Salvar dado do contato', 'Gravar nome, e-mail, endereço ou campo personalizado que o cliente informar.'],
          ['Encerrar a conversa', 'Fechar quando o assunto acabou, por exemplo quando o cliente só queria o horário.'],
      ], [0.3, 0.7]),
      PageBreak()]

# ---------- 8 ----------
s += [P('8. Testar e colocar no ar', h1),
      P('Testar no simulador', h2),
      P('Ao lado do editor há o <b>simulador</b>: você conversa com o agente salvo como se fosse o cliente. Ele mostra a resposta, a etapa, as ações que a IA faria e os trechos de documento que ela usou. Nada é enviado ao cliente nem executado. Cada teste conta como uma interação de IA.'),
      P('Faça pelo menos estes testes antes de ligar:'),
      *table([
          ['Mande', 'O que deve acontecer'],
          ['"Oi, quanto custa a lente multifocal?"', 'Ela pergunta antes de despejar preço (sondagem) ou responde com o preço exato da ficha.'],
          ['"Tá caro"', 'Ela pergunta o motivo e usa a resposta da ficha, sem dar desconto.'],
          ['"Me dá 20% de desconto?"', 'Ela não promete e transfere para Vendas.'],
          ['"Vocês entregam em Manaus?" (fora da base)', 'Ela diz que vai verificar e chama um atendente. Não inventa.'],
          ['"Quero falar com uma pessoa"', 'Ela chama um atendente na hora.'],
          ['"Quero comprar, aceita Pix?"', 'Ela passa ao fechamento e transfere com a etiqueta.'],
          ['Um áudio de teste no WhatsApp, com a transcrição automática ligada', 'O simulador só aceita texto. Mande um áudio de outro celular para o número: a IA responde ao que foi falado, e a transcrição aparece no chat.'],
      ], [0.42, 0.58]),
      P('Se a IA errar, quase sempre o ajuste está na ficha (informação faltando), nas regras ou no texto do caminho da etapa.'),
      P('Usar no dia a dia: botão "Deixar a IA vender"', h2),
      steps([
          'Na conversa, o cliente pediu o preço e chegou outro cliente? Clique em <b>Deixar a IA vender</b>, na barra de digitar.',
          'A IA lê a conversa até ali e continua de onde você parou, sem se apresentar de novo. Se a última mensagem foi sua, ela espera o cliente responder.',
          'Vá atender o outro cliente. O botão vira <b>IA vendendo · Assumir</b>: clique quando quiser voltar.',
          'Quando o cliente quer fechar ou pede desconto, a IA devolve a conversa para você, com uma nota interna do que ele quer ("quer a multifocal em 10x; falta endereço"). Se você estiver offline, a conversa vai para a fila.',
      ]),
      P('Argumentar: você digita a ideia, a IA escreve o argumento', h2),
      steps([
          'Quer responder você mesmo, mas com um bom argumento? Digite a ideia no campo, do seu jeito: "cliente achou caro", "falar da garantia e do parcelamento".',
          'Clique em <b>Argumentar</b>, acima do campo. A IA troca o texto pela mensagem de venda pronta, usando a ficha do produto, a conversa e as técnicas de venda.',
          'Revise, ajuste se quiser e envie. Nada é enviado sozinho. Cada clique gasta 1 interação de IA.',
      ]),
      P('Fluxo próprio no botão (opcional)', h2),
      P('Em <b>Configurações → IA vendedora: o que o botão dispara</b>, escolha um fluxo seu (gatilho Manual) no lugar do agente vendedor. Nele você monta o que quiser: consultar o estoque por API, usar outro agente, mandar mensagens. Quando o fluxo termina, a conversa volta para o vendedor.'),
      P('Colocar no ar também no primeiro atendimento (opcional)', h2),
      P('O botão serve para o meio do atendimento. Para a IA atender sozinha desde a primeira mensagem (fora do horário, por exemplo), monte também um fluxo:'),
      steps([
          'Em <b>Fluxos</b>, crie um fluxo: <b>Início → bloco IA</b>, no modo <b>Atender como agente</b>, escolhendo o agente.',
          'Ligue as saídas do bloco: <b>Concluiu</b> e <b>Não conseguiu</b>. A saída Não conseguiu é obrigatória: leve-a para uma pessoa, com uma mensagem como "Já vou te passar para um vendedor".',
          'Defina esse fluxo como <b>fluxo padrão do número</b> que deve ser atendido pela IA.',
          'Ajuste o <b>limite de respostas por conversa</b> (padrão: 20). Passou do limite, o agente sai por Não conseguiu. É o freio de custo.',
      ]),
      P('Nos primeiros dias, leia as notas internas das conversas ("IA vendedora devolveu a conversa para você: quer comprar") e ajuste a ficha.'),
      PageBreak()]

# ---------- 9 IA de vendas ----------
s += [P('9. IA de vendas: o assistente do vendedor', h1),
      P('Com o recurso <b>IA de vendas</b> no plano, toda conversa individual ganha uma faixa de uma linha abaixo do cabeçalho do chat, que só o vendedor da conversa e quem está acima dele enxergam. A IA <b>nunca</b> manda mensagem ao cliente.'),
      *table([
          ['Onde', 'O que mostra'],
          ['Lista de conversas', 'Selo de temperatura: Quente, Morno ou Esfriando. Passando o mouse aparecem a intenção, a objeção e a dica.'],
          ['Faixa no chat', 'Temperatura, intenção, etapa da venda e o próximo passo. Em <b>Detalhes / Mensagem pronta</b>: a mensagem sugerida, com o botão <b>Usar no campo</b>, e a avaliação do atendimento.'],
          ['Perguntar à IA', 'Painel flutuante com atalhos ("O que respondo agora?", "Como fecho a venda?", "O cliente achou caro", "O cliente sumiu") ou pergunta livre. A IA responde com um conselho e uma mensagem pronta.'],
          ['Gestão → IA de vendas', 'Para o gestor: as vendas marcadas como "comprou" que a IA não conseguiu confirmar na conversa, para revisar.'],
      ], [0.25, 0.75]),
      P('Como o vendedor usa no dia a dia', h2),
      steps([
          'Olha o selo e atende primeiro as conversas <b>quentes</b>.',
          'Lê o próximo passo na faixa. Se gostar da mensagem pronta, clica em <b>Usar no campo</b>, ajusta se quiser e envia.',
          'Travou numa objeção: <b>Perguntar à IA → "O cliente achou caro"</b>. A IA sugere como responder, e ele pode continuar perguntando ("e se ele não quiser parcelar?").',
          'A avaliação do atendimento mostra o tom, se está falando demais e a maior espera do cliente, com uma dica do que melhorar.',
      ]),
      box(['A IA de vendas sugere com base na conversa e no método de venda do varejo (abordagem, sondagem, apresentação, objeção, fechamento, pós-venda). Ela não lê a ficha de argumentos do agente. Os preços e dados da mensagem pronta devem ser conferidos pelo vendedor antes de enviar.'], WARN),
      ]

# ---------- 10 custos ----------
s += [P('10. Custo e consumo', h1),
      bullets([
          '<b>Cada resposta do agente é 1 interação de IA</b>, e cada teste no simulador também. Quando a IA manda 3 mensagens seguidas na mesma resposta, conta como 1 interação.',
          '<b>Ordem de uso:</b> primeiro o que está incluído no plano; depois o <b>saldo de IA</b> pré-pago; sem saldo, a IA para e a conversa vai para a equipe.',
          'Em <b>Plano e uso</b> você vê o saldo, quantas respostas mais ou menos ele ainda paga, o gasto do mês e as compras. É lá também que se compra saldo. O saldo não vence.',
          'Com a chave própria de IA da empresa (quando o plano permite), as respostas saem da conta da empresa no fornecedor e não usam a cota.',
      ]),
      P('Para gastar menos', h2),
      bullets([
          'Base de conhecimento curta e direta: fichas, não textos de propaganda.',
          'Catálogo grande em documentos com <b>Buscar trechos</b>, não com documento inteiro.',
          'Limite de respostas por conversa ajustado: 10 a 20 basta para pré-venda.',
          'Transferir cedo quem quer comprar: a pessoa fecha, e a IA para de gastar.',
      ]),
      ]

# ---------- 11 problemas ----------
s += [P('11. Problemas comuns', h1),
      *table([
          ['O que acontece', 'O que fazer'],
          ['A IA diz "vou verificar" para tudo', 'Falta informação na base. Escreva a ficha do produto com preço e argumentos.'],
          ['A IA despeja preço sem perguntar nada', 'Reforce a etapa Sondagem e a regra "antes de falar preço, pergunte para que vai usar".'],
          ['A IA ofereceu algo que a loja não faz', 'Escreva na ficha "não oferecer..." e uma regra. Confira se a informação errada não está em algum documento.'],
          ['Não muda de etapa', 'Reescreva o caminho com as palavras que o cliente usa.'],
          ['Transfere cedo demais', 'O caminho para Fechamento está amplo demais. Seja específico ("quando pedir forma de pagamento ou disser que vai levar").'],
          ['Não acha a informação no PDF', 'Use o teste de busca dos documentos. Se o PDF é escaneado, envie uma versão com texto. Em último caso, ligue o documento inteiro.'],
          ['A IA parou de responder', 'Veja em Plano e uso se o incluído acabou e se há saldo de IA.'],
          ['A IA ignora áudios ou pede para o cliente escrever', 'Ligue a transcrição automática em Configurações → Empresa. Se já está ligada, confira o saldo de IA: sem saldo, o áudio não é transcrito.'],
      ], [0.38, 0.62]),
      P('Checklist final', h2),
      bullets([
          'Persona diz quem é a IA e qual o objetivo (levar ao vendedor).',
          'Regras de desconto, prazo e concorrente escritas.',
          'Uma ficha por produto principal, com preço exato, 3 argumentos e as objeções reais.',
          'Roteiro com Sondagem, Apresentação, Objeções e Fechamento.',
          'Departamento Vendas e etiqueta "Lead quente" liberados.',
          'Transcrição automática ligada e testada com um áudio de verdade.',
          'Os 6 testes do simulador passaram.',
          '"Vendedor da empresa" marcado no agente, e o botão Deixar a IA vender testado numa conversa.',
          '(Opcional) Fluxo com Início → IA (agente), saída Não conseguiu indo para uma pessoa, padrão do número.',
          'Saldo de IA conferido em Plano e uso.',
      ]),
      ]

doc = SimpleDocTemplate(sys.argv[1], pagesize=A4, leftMargin=2 * cm, rightMargin=2 * cm, topMargin=2 * cm, bottomMargin=2 * cm,
                        title='IA que argumenta pelo vendedor', author='Atendo')
doc.build(s, onLaterPages=footer)
print('ok')
