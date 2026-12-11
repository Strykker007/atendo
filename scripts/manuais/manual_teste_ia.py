# Gera docs/manuais/teste-ia-completo.pdf. Requer reportlab e as fontes Arial do macOS.
# Uso: python3 scripts/manuais/manual_teste_ia.py docs/manuais/teste-ia-completo.pdf
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from estilo import *  # noqa: F401,F403

s = []
# ---------- capa ----------
s += [Spacer(1, 5 * cm), P('Testar a IA do sistema', title),
      P('Como habilitar cada serviço de IA num cliente e o roteiro de testes: IA que argumenta, IA que vende no lugar do vendedor, arquivos no agente, leitura de fotos e IA de vendas.', subtitle),
      P('Para: quem administra a plataforma e vai testar com um cliente.', small),
      P('Versão de 11 de dezembro de 2026.', small), PageBreak()]

# ---------- 0 ----------
s += [P('Antes de começar', h1),
      P('Três coisas precisam estar prontas. As duas primeiras são da equipe técnica: se algum botão deste manual não aparecer, comece conferindo aqui.'),
      *table([
          ['O quê', 'Como saber que está ok'],
          ['<b>1. Versão publicada</b> com as atualizações de banco (<i>pnpm db:migrate</i>).', 'Em Fluxos → Agentes de IA, o agente tem a seção "Arquivos que a IA pode enviar".'],
          ['<b>2. Chaves de IA no servidor.</b> Texto e fotos: <i>AI_PROVIDER=openai</i>, <i>AI_API_KEY</i> (conta GPT da plataforma) e <i>AI_MODEL=gpt-4o-mini</i>. Áudio: <i>AI_TRANSCRIBE_API_KEY</i>.', 'No chat aparece "Sugerir resposta" acima do campo de digitar e "Transcrever" nos áudios.'],
          ['<b>3. Um número de teste</b>: o celular de quem testa, ou do cliente amigo que sabe do teste.', 'Nunca teste mandando mensagem para cliente real que não sabe do teste.'],
      ], [0.55, 0.45]),
      box(['<b>O modelo precisa enxergar foto.</b> O gpt-4o-mini enxerga. Se o servidor estiver usando um modelo só de texto (por exemplo Llama no Groq), tudo funciona, menos a leitura de fotos: a IA só fica sabendo que "o cliente mandou uma foto".'], WARN),
      PageBreak()]

# ---------- 1 ----------
s += [P('1. Liberar as funções no cliente', h1),
      P('Feito por quem administra a plataforma, uma vez por cliente.'),
      steps([
          'No menu, abra <b>Clientes</b> e ache o cliente do teste.',
          'Na linha dele, clique em <b>Personalizar</b> (abaixo do nome do plano). Abre "Personalizar plano".',
          'Marque <b>Personalizar funcionalidades</b>. Aparece a lista: marque as da tabela abaixo e clique em <b>Salvar</b>.',
      ]),
      *table([
          ['Funcionalidade', 'O que libera no teste'],
          ['Copiloto de IA', 'Botões acima do campo de digitar: <b>Argumentar</b>, Sugerir resposta, Reescrever.'],
          ['IA nos fluxos', 'Tela <b>Agentes de IA</b> e o botão <b>Deixar a IA vender</b> no chat.'],
          ['Fluxos de automação', 'Tela Fluxos (para o teste opcional de fluxo próprio, seção 4).'],
          ['Transcrição de áudio', 'Marcada sozinha junto com as funções de IA: a IA precisa entender áudio.'],
          ['Leitura de fotos pela IA', 'A IA entende as fotos que o cliente manda.'],
          ['IA de vendas', 'Faixa no topo da conversa (quente/frio, objeção) e a tela IA de vendas.'],
      ], [0.32, 0.68]),
      box(['<b>Para o plano inteiro</b>, em vez de um cliente só: menu <b>Planos</b>, abra o plano e marque as mesmas funcionalidades. Todos os clientes daquele plano recebem.']),
      P('Confira o saldo', h2),
      P('Ainda em Personalizar plano, em <b>Limites</b>, veja <b>Interações de IA/mês</b>. Para o teste, deixe um número folgado (por exemplo 500) ou dê saldo de IA ao cliente. Sem incluído e sem saldo, a IA para de responder e o teste parece com defeito.'),
      PageBreak()]

# ---------- 2 ----------
s += [P('2. Configurar dentro do cliente', h1),
      P('Na tela Clientes, entre no cliente para ver o sistema como o administrador dele. Os passos abaixo são feitos lá dentro.'),
      P('2.1 Ligar a transcrição e a leitura de fotos', h2),
      steps([
          'Abra <b>Configurações</b>, aba <b>Empresa</b>.',
          'Em <b>Transcrição automática para a IA</b>, marque a caixa (fica "Ligada").',
          'Em <b>Leitura de fotos pela IA</b>, marque a caixa (fica "Ligada").',
          'Em <b>IA vendedora: o que o botão dispara</b>, deixe <b>Agente vendedor</b> por enquanto.',
      ]),
      P('2.2 Criar o agente vendedor', h2),
      steps([
          'Abra <b>Fluxos → Agentes de IA</b> e clique em <b>Novo agente</b>.',
          '<b>Persona</b>: "Você é a Ana, vendedora da Farmácia X. Atende com simpatia e ajuda o cliente a escolher."',
          'Marque <b>Vendedor da empresa</b>. Isso liga as técnicas de venda e faz aparecer o botão no chat.',
          '<b>Base de conhecimento</b>: escreva a ficha de 2 ou 3 produtos de verdade, com preço exato, parcelamento, 3 argumentos e as objeções comuns com a resposta. Exemplo: "Protetor solar X 50 FPS: R$ 89,90 ou 3x de R$ 29,97. Não deixa a pele oleosa, resiste à água por 80 min. Se acharem caro: rende 2 meses de uso diário."',
          'Em <b>Arquivos que a IA pode enviar</b>, clique em <b>Adicionar arquivo</b>, envie uma foto de produto e escreva o que é e quando enviar: "foto do protetor solar X; enviar quando o cliente pedir foto ou perguntar como é a embalagem". Se quiser, envie também um vídeo.',
          'Confira se <b>Ligado</b> está marcado no topo e clique em <b>Salvar</b>.',
          'No <b>simulador</b>, ao lado, escreva como cliente: "quanto é o protetor?". A IA deve responder com o preço da ficha. Peça "tem foto?" e veja aparecer a ação "Enviar arquivo". O simulador não envia nada.',
      ]),
      P('2.3 IA de vendas', h2),
      P('Abra o menu <b>IA de vendas</b>. A chave no topo deve estar como <b>Análise da IA de vendas ligada</b>. É o padrão.'),
      PageBreak()]

# ---------- 3 ----------
s += [P('3. Roteiro de testes', h1),
      P('Use dois aparelhos: o <b>celular de teste</b> fazendo o papel do cliente, mandando mensagem para o número do cliente no sistema, e o <b>computador</b> com o sistema aberto, logado como vendedor.'),
      *table([
          ['Teste', 'Como fazer', 'O que deve acontecer'],
          ['<b>1. Argumentar</b>', 'Do celular, pergunte o preço de um produto da ficha. No computador, abra a conversa, digite no campo "cliente achou caro" e clique em <b>Argumentar</b>.', 'O texto do campo vira uma mensagem de venda com o preço e o argumento da ficha. Nada é enviado até você clicar em enviar.'],
          ['<b>2. Deixar a IA vender</b>', 'Na mesma conversa, clique em <b>Deixar a IA vender</b>, na barra do campo de digitar. Do celular, mande "tá caro".', 'O botão vira <b>IA vendendo · Assumir</b>. A IA responde ao "tá caro" com o argumento da ficha, sem se apresentar de novo.'],
          ['<b>3. A IA devolve</b>', 'Do celular, mande "quero comprar, aceita Pix?".', 'A conversa volta para você, com nota interna "IA vendedora devolveu a conversa para você (…)" e um resumo do que o cliente quer.'],
          ['<b>4. Assumir</b>', 'Repita o teste 2 e, com a IA vendendo, clique em <b>IA vendendo · Assumir</b>.', 'A IA para na hora e a conversa fica com você.'],
          ['<b>5. Vendedor offline</b>', 'Clique em Deixar a IA vender, saia do sistema (deslogue) e, do celular, mande "quero fechar".', 'A conversa vai para a fila do departamento, com nota dizendo que o vendedor estava offline.'],
          ['<b>6. Arquivo</b>', 'Com a IA vendendo, do celular pergunte "tem foto do protetor?".', 'A IA manda uma frase e, logo depois, a foto cadastrada. Nota interna: "enviou o arquivo".'],
          ['<b>7. Foto do cliente</b>', 'Com a IA vendendo, do celular mande a foto de uma caixa de produto e pergunte "vocês têm esse?".', 'A IA responde sabendo qual é o produto da foto.'],
          ['<b>8. Áudio</b>', 'Com a IA vendendo, do celular mande um áudio: "qual o preço do protetor?".', 'A IA responde ao que foi falado no áudio.'],
          ['<b>9. IA de vendas</b>', 'Com você atendendo (sem a IA vendendo), converse alguns minutos pelo celular como um cliente interessado.', 'Aparece a faixa no topo da conversa (Quente, Morno…) com a próxima ação.'],
          ['<b>10. Não é venda</b>', 'Na faixa, clique em <b>Não é venda</b>.', 'A faixa vira "IA de vendas desligada para este contato". "Voltar a analisar" religa.'],
      ], [0.17, 0.42, 0.41]),
      box(['<b>Se a última mensagem foi sua</b> quando você clicou em Deixar a IA vender, a IA espera o cliente responder antes de falar. É de propósito: ela não fala por cima do vendedor.']),
      PageBreak()]

# ---------- 4 ----------
s += [P('4. Teste opcional: fluxo próprio no botão', h1),
      P('Para a IA fazer mais do que conversar (por exemplo, consultar o estoque num sistema da farmácia), o botão pode disparar um fluxo montado por você.'),
      steps([
          'Em <b>Fluxos</b>, crie um fluxo com o gatilho <b>Manual</b>. Monte: Início → <b>Requisição HTTP</b> (consulta ao sistema externo) → bloco <b>IA</b> no modo Atender como agente, escolhendo o agente vendedor. Ligue o fluxo.',
          'Em <b>Configurações → Empresa → IA vendedora: o que o botão dispara</b>, escolha esse fluxo.',
          'Na conversa, clique em <b>Deixar a IA vender</b>.',
      ]),
      P('Deve acontecer: o fluxo roda; o botão mostra <b>IA vendendo · Assumir</b>; quando o fluxo termina, a conversa volta para o vendedor. Para voltar ao normal, escolha <b>Agente vendedor</b> de novo na mesma opção.'),
      box(['<b>Limite de hoje:</b> a consulta HTTP roda como um passo do fluxo, antes ou depois da IA. A IA ainda não chama a consulta sozinha no meio da resposta.'], WARN),
      P('5. Medir o custo', h1),
      P('Para definir o preço além dos R$ 50, anote o consumo ao fim de cada dia de teste:'),
      steps([
          'Entre no cliente (como administrador da plataforma) e abra <b>Plano e uso</b>.',
          'Na tabela <b>IA no mês, por tipo de uso</b>, veja quantas vezes cada uso rodou e o <b>Custo</b>, que é o custo real do fornecedor de IA. A coluna Custo só aparece para você; o cliente vê só as quantidades.',
          'Divida o custo pelo número de vezes para ter o custo médio de cada Argumentar, cada resposta do agente, cada foto lida e cada áudio transcrito.',
      ]),
      PageBreak()]

# ---------- 6 ----------
s += [P('6. Se algo não aparecer', h1),
      *table([
          ['Problema', 'O que conferir'],
          ['Não aparece o botão <b>Argumentar</b>.', 'Copiloto de IA no plano; um agente com <b>Vendedor da empresa</b> marcado e <b>Ligado</b>; recarregue a página (F5).'],
          ['Não aparece <b>Deixar a IA vender</b>.', 'IA nos fluxos no plano; agente vendedor ligado (ou o fluxo escolhido em Configurações ligado). Não aparece em conversa encerrada.'],
          ['Não aparece <b>Leitura de fotos</b> ou <b>Transcrição automática</b> em Configurações.', 'A função não foi liberada no plano (seção 1), ou o usuário não tem permissão de cuidar da cobrança. Entre como administrador do cliente.'],
          ['A IA não responde.', 'Plano e uso: acabou o incluído e não há saldo de IA? Veja também as notas internas da conversa: a IA avisa quando entrega para a equipe.'],
          ['A IA não entendeu a foto.', 'Leitura de fotos ligada? Foto acima de 5 MB ou em formato do iPhone (HEIC) não é lida. Confirme com a equipe técnica que o modelo enxerga imagem.'],
          ['A IA mandou o arquivo errado ou não mandou.', 'Reescreva o "quando enviar" do arquivo de forma mais específica e salve o agente.'],
          ['A IA inventou preço.', 'O preço não está na ficha. A IA só deve usar o que está na base: complete a ficha.'],
      ], [0.38, 0.62]),
      P('Ao reportar um problema', h2),
      bullets([
          'Nome do cliente e telefone do contato da conversa.',
          'Horário aproximado da mensagem.',
          'Print da conversa, incluindo as notas internas (elas dizem o que a IA fez e por quê).',
      ]),
      ]

doc = SimpleDocTemplate(sys.argv[1], pagesize=A4, leftMargin=2 * cm, rightMargin=2 * cm, topMargin=2 * cm, bottomMargin=2 * cm,
                        title='Testar a IA do sistema', author='Atendo')
doc.build(s, onLaterPages=footer_with('Manual: testar a IA do sistema'))
print('ok')
