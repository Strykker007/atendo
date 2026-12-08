# Respostas rápidas

Mensagens prontas, em pastas, que a equipe usa no chat: pelo painel da direita ou pelo atalho `/`
no campo de mensagem. Cadastro em **Respostas rápidas** (`/respostas`, permissão
`quick_replies.manage`). Texto com `{{variáveis}}` ([Variáveis](variaveis.md)) e anexo opcional
(com anexo, o texto vira legenda). No modo de responder, escolher envia na hora; fora dele, só
coloca no campo.

## Pasta por unidade

<a id="pasta-por-unidade"></a>Cliente com mais de uma unidade ([Empresas](empresas.md)): cada pasta
pode ser de **todas as unidades** (padrão) ou de **uma** (campo "Unidade" ao criar/renomear a pasta;
a lista mostra o nome da unidade ao lado da pasta). Na conversa — painel da direita, atalho `/`,
barra do campo e agendamento — só aparecem as pastas gerais e as da unidade do **número** da
conversa: o Pix, o endereço e o nome de uma loja não vão para o cliente da outra.

| Peça | Onde |
|---|---|
| `quick_reply_folders.companyId` (opcional; unidade apagada → volta a geral) | migration `20270306000000_quick_reply_folder_company` |
| API: `GET /quick-replies` devolve as gerais + as da unidade selecionada no topo (ou das unidades permitidas a quem é restrito); sem seleção, admin vê todas. Criar/editar valida que a unidade é do cliente | `auth/company-owned.ts` (`visibleCompanyWhere`, `assertOwnCompany`) |
| Tela da conversa recorta pela unidade do número (`numbers[].companyId`); até saber a unidade, não mostra nenhuma | `useConversationQuickReplies` |

Prefira `{{empresa}}` no texto quando só o nome muda ([Variáveis](empresas.md#variavel-empresa)); pasta por
unidade é para o que não é variável (chave Pix, tabela de preços, endereço). Junção Extra + Mega:
`scripts/prod/ops/2026-12-03-juntar-extra-mega/separar.sh`. Fluxos e chaves Pix seguem a mesma
regra: [Empresas → O que é de cada unidade](empresas.md#o-que-é-de-cada-unidade).

## Campos para preencher

Para mensagens repetitivas que mudam a cada envio (notificação de condomínio com apartamento, data,
hora e artigos; aviso de mudança; liberação de visitante), a resposta vira um **modelo**: declara
campos que só quem envia sabe e, ao escolher, abre um formulário.

**Quem decide se há formulário é a lista de campos salva na resposta, nunca o texto.** Resposta sem
campos (e sem foto na hora) é uma resposta rápida comum, como sempre foi: "Olá
{{contact.first_name}}, vou te atender em instantes" continua indo com um clique.

| Origem no texto | Exemplo | Quem preenche |
|---|---|---|
| Sistema | `{{contact.first_name}}`, `{{empresa}}`, `{{saudacao}}`, `{{agent.name}}` | o sistema, sempre (sem formulário) |
| Campo para preencher | `{{campo.apto}}`, `{{campo.artigos}}` | quem envia, no formulário |

### Criando o modelo (`/respostas` → resposta)

- **"+ Campo para preencher"**: nome, tipo, obrigatório. Criar já coloca `{{campo.<chave>}}` no fim do
  texto (a chave sai do nome: "Número do apto" → `numero_do_apto`); o menu de variáveis do texto
  ganha o grupo "Campos para preencher" para inserir onde quiser. Renomear não muda a chave.
- Tipos: texto curto, texto longo, número, data (sai `dd/mm/aaaa`), hora, lista (escolhe um),
  lista (escolhe vários — um por linha na mensagem). Opção de lista: `Rótulo` ou
  `Rótulo = texto que entra na mensagem` (ex.: `Art. 12 = Art. 12 – É proibido barulho após 22h`).
- Data/hora podem **começar com hoje/agora** (do momento do envio).
- **Atalho da ficha** (opcional): um campo fixo (nome, telefone, e-mail, endereço, observações) ou um
  campo personalizado. Só vira atalho no formulário — **nunca preenche sozinho**.
- **Anexo**: fixo (o mesmo sempre) ou **pedir foto na hora do envio** (obrigatória no formulário; tira
  o anexo fixo).
- Filtros valem nos campos: `{{campo.apto | upper}}`, `{{campo.bloco || 'sem bloco'}}`.
- **Não salva** (editor e API, `replyFieldErrors`): campo no texto que não foi criado, campo criado
  que não está no texto, chave repetida, lista sem opção. O editor também bloqueia `{{variável}}`
  que não existe (`unknownReplyVariables`: sistema, variáveis da empresa e campos da ficha já usados
  em algum contato) — antes, variável digitada errado virava vazio em silêncio.
- Na lista de respostas, o modelo tem o selo **"modelo · N campo(s) + foto"**.

### Enviando (chat)

- No painel e no atalho `/`, o modelo tem o selo **📝 N** (e 📷 se pede foto): quem clica sabe que abre
  um formulário. Escolher abre o formulário **no próprio chat**, numa faixa no lugar do campo de
  digitação (`QuickReplyFillDock`, `components/chat/QuickReplyFill.tsx`; estado em
  `useQuickReplyFill`, no `ChatPane`). Sem janela por cima: a conversa continua à vista. Campos em
  duas colunas (texto longo e lista de vários ocupam a linha), Esc ou ✕ fecha, "Colocar no campo"
  e "Enviar" no rodapé. Antes era um modal montado dentro do `<form>` do composer (form aninhado):
  enviar, soltar a foto e Esc chegavam também ao chat — não enviava e a conversa se perdia ao fechar.
- **Foto:** clicar escolhe; **arrastar o arquivo para a conversa** com a faixa aberta põe na foto do
  formulário (não abre a prévia de mídia). **Arrastou a foto antes de escolher o modelo:** na prévia
  da imagem, **"Usar numa resposta"** lista os modelos que pedem foto; escolher fecha a prévia e abre
  o formulário com a foto (e o rabisco, se houver) já anexada. Só com um arquivo na prévia.
- **Campos começam vazios.** Ao lado de cada um, o valor da ficha como atalho (`⤷ 302`): um clique
  coloca no campo, editável. **"Preencher tudo da ficha"** traz de uma vez os que têm atalho.
- **"Ficha de"**: começa no contato da conversa e pode ser trocada por qualquer contato (busca por
  nome/telefone). Mandar a notificação do 302 para o subsíndico usa a ficha do morador, não a de
  quem recebe. As variáveis do sistema (`{{contact.name}}`) continuam sendo de quem recebe.
- **Prévia** ao vivo de como o contato vai ver (foto + legenda): bolha tracejada "Prévia · ainda não
  enviada" no fim da conversa, onde a mensagem vai entrar (`QuickReplyGhost`).
- **Enviar** (Enter nos campos de uma linha): obrigatório vazio ou foto faltando fica vermelho e não
  sai. **Colocar no campo**: a mensagem pronta vai para o campo de mensagem para um ajuste à mão.
- O envio segue o caminho de sempre da resposta rápida (quota, janela de 24h da API oficial,
  ledger). O que a pessoa digita não vira variável no envio (`{{` vira `{ {`).
- No agendamento de mensagem, modelo com campos aparece desabilitado ("use no chat") — próxima fase.

### Envios anteriores

Cada envio de um modelo fica em `quick_reply_uses` (quem, quando, conversa, "Ficha de", valores,
texto preenchido e a foto pedida na hora). No formulário, **"Usar um envio anterior"** lista os
últimos 30 do modelo, com busca no texto ("302", "Maria"): escolher preenche tudo de novo (valores,
ficha e foto) — segunda via para o morador, ou mandar para a administração. Registrar é
independente do envio: se falhar, o atendimento segue.

### Dados e API

- `quick_replies.fields` (JSONB, `ReplyField[]` de `@atendo/shared` → `reply-fields.ts`) e
  `quick_replies.askMedia` (migração `20270302000000_quick_reply_fields`, aditiva). Tabela
  `quick_reply_uses` (apagar a resposta apaga os envios dela).
- `POST/PATCH /quick-replies` aceitam `fields` (lista ou `null`) e `askMedia`; a API normaliza
  (`sanitizeReplyFields`) e confere com o texto (400 com a lista de problemas).
- `GET /quick-replies/:id/uses?q=` e `POST /quick-replies/:id/uses` (qualquer pessoa da equipe;
  mídia, conversa e contato só do próprio cliente).
- Duplicar, exportar/importar e modelos de cliente levam os campos e o "pedir foto na hora".
