# 08 — Front-end

Next.js 15 (App Router), React 19, Tailwind, TanStack Query, Zustand, Socket.IO client, lucide-react.

## Layout

```
┌──────────┬────────────────┬──────────────────────────┬──────────────┐
│ Sidebar  │ ConversationList│ ChatPane                 │ QuickReplies │
│ (menu)   │ número ▾        │ contato · tags · encerrar│ pastas       │
│ recolhe  │ [Aguard|Em|Enc] │ ┌──────────────────────┐ │  └ respostas │
│ p/ ícones│ busca / tags    │ │ bolhas estilo WhatsApp│ │              │
│          │ ─────────────── │ └──────────────────────┘ │ clique →     │
│          │ conversas       │ [ digite… ]         (➤)  │ insere texto │
└──────────┴────────────────┴──────────────────────────┴──────────────┘
   w-56/16       360–400px           flex-1                   320px (xl+)
```

Responsivo:
- `< md` (celular): mostra **ou** a lista **ou** o chat (botão voltar no cabeçalho).
- **Sem zoom ao tocar em campo** (11/11/2026): o iPhone (Safari e app na tela inicial) dá zoom em campo com
  letra < 16px. `globals.css` força 16px em `input`/`textarea`/`select`/`contenteditable` só em tela de
  toque (`hover: none` e `pointer: coarse`); o zoom de pinça continua liberado (não usamos `maximum-scale`).
- `< lg`: tags do chat descem para uma linha abaixo do cabeçalho.
- `TagPicker exclusive` (só no cabeçalho do chat — tags do atendimento e do contato): marcar uma tag tira as opostas diretas dela (`Tag.conflictIds`) e avisa com `toast.warn`. Nos filtros (lista, relatórios, transmissões) fica sem `exclusive`: "A ou B" é filtro válido. A API aplica a mesma regra.
- `< xl`: painel de respostas rápidas some (toggle no cabeçalho do chat).

## Estrutura

```
src/
├── app/
│   ├── layout.tsx          html + Providers (react-query)
│   ├── login/page.tsx
│   └── (app)/              rotas autenticadas
│       ├── layout.tsx      restaura sessão via /auth/refresh, monta Sidebar, liga o socket
│       ├── conversas/      3 colunas
│       ├── numeros/        cards de números, modais de criar/trocar/QR
│       ├── pesquisas/      pesquisas de satisfação: lista (padrão, desativar), editor com escala, recusa, comentário, agradecimento, prazo e prévia do WhatsApp ([pesquisa-de-satisfacao.md](pesquisa-de-satisfacao.md)). Modal de encerrar: 'Enviar pesquisa de satisfação ao encerrar' (marcada com a padrão; desabilita o fluxo)
│       ├── tags/           CRUD com paleta de cores; "Conflita com" no modal (badge ⇄ N na linha)
│       │                   abas Transição × Permanentes (`tags.kind`); `tagsOfKind` recorta o tipo em cada caixa
│       ├── equipe/         atendentes: criar, ativar/desativar, redefinir senha. Tabela (md+) em largura total, com a coluna **Ações fixa à direita** (só ícones); no celular, cartões
│       ├── escalas/        tudo que é horário, em abas (`components/escalas/EscalasTabs`, cada aba com a permissão dela): `aprovacoes/` painel do gestor — quem está no turno, plantão excepcional, acesso temporário (`team.manage`); `turnos/` escalas de trabalho e vínculo com colaboradores (`team.manage`; `/configuracoes/escalas` redireciona); `horario-atendimento/` quadros/faixas/exceções (`settings.manage`) ([escalas.md](escalas.md))
│       ├── plano/          medidores de uso, excedente, explicação do limite; checkout Asaas em modal (PIX com QR + copia e cola e polling de 4 s, ou cartão) — `components/billing/AsaasCheckoutModal`
│       ├── configuracoes/  aparência, boas-vindas, fluxos padrão, segurança; horários e escalas viraram atalhos para `escalas/`
│       ├── admin/          Financeiro do dono (KPIs, série, assinaturas, faturas, margem)
│       ├── clientes/       Clientes do dono: busca (nome, razão social, CNPJ, e-mail do admin, empresa) + filtros (plano, assinatura, vencimento, ativos, **presença** — online agora, acessou em 24 h, sem acesso há 7+ dias, nunca acessou — e **conexão** — todos conectados, algum com problema, conectado sem receber, sem número ativo, com Meta, com QR; os dois últimos vêm do monitor ao vivo) e ordenação (inclui atividade recente), no navegador; os números do resumo ao vivo são atalhos para esses filtros; criar, plano/status, ativar, Entrar como. Tabela em largura total, com a coluna **Ações fixa à direita** (Editar, Ativação, Empresas e Ativar/Desativar só com ícone; "Entrar" com texto). **Alterar em massa**: caixas de seleção por linha (e "todos da lista"; trocar de filtro limpa a seleção) abrem `BulkTenantsDialog`, que aplica plano, status da assinatura, vencimento (pula quem é Stripe/Asaas), cobrança das empresas e reativar/desativar (com opção de cancelar a assinatura), cliente a cliente pelas mesmas rotas da edição individual, e mostra no fim o que mudou, o que foi pulado e os erros. Monitor ao vivo (`useTenantsLive`, `GET /monitor/tenants`): coluna Atividade (Online · N com o painel aberto agora, senão "Visto há…"/"Nunca acessou"), coluna Números com cada número e a saúde (Conectado, QR pendente, Desconectado, Erro, Sem receber, Desativado) e resumo no topo (clientes online, números conectados, com problema). Recarrega nos eventos `tenant_presence`/`tenant_number` e a cada 60 s
│       └── relatorios/     abre com visão pronta do dia (KPIs + gráficos); filtros no topo (atalhos, data inicial/final, tag, consultor) valem para a tela inteira; 'Relatório personalizado' expande o construtor (métrica, agrupamento, filtros, tabela, CSV, salvos)
│           ├── satisfacao/ Relatório de satisfação (`GET /reports/satisfaction`): período, pesquisa, consultor, escala; KPIs (nota média/NPS, satisfeitos, taxa de resposta, recusas), distribuição, tabela por consultor (clique filtra) e feedbacks com filtro por nota. Link no cabeçalho de /relatorios
│           └── ranking/    Abas *Ranking do período* e *Metas do mês* (`GoalsBoard`: progresso, ritmo esperado, projeção, editor de metas com padrão + individual e copiar do mês anterior — [metas.md](metas.md)). Coluna Satisfação quando o plano tem pesquisa. Recurso `consultant_ranking` (`FeatureLocked` sem ele). Ranking de consultores (`GET /reports/ranking-consultants`): atalhos Hoje / Últimos 7 dias / Mês atual (padrão) / Personalizado + tag; pódio 1º-2º-3º por vendas e tabela ordenável (nome, concluídos, vendas, conversão, TMA). Link no cabeçalho de /relatorios
├── components/
│   ├── layout/Sidebar.tsx | CompanySwitcher.tsx (empresa ativa, ver empresas.md) | UsageBanner.tsx | ImpersonationBanner.tsx (faixa 'Você está vendo X como dono')
│   ├── chat/ConversationList (botão 👥 agrupa a fila por atendente) | ChatPane | TagPicker | QuickRepliesPanel
│   ├── numbers/ProviderForm | NumberDialogs | QrModal
│   └── ui/Modal | Toast | Confirm | Page   primitivos: modal, toasts, confirmação, cabeçalho/shell de página
└── lib/
    ├── api.ts      fetch com Bearer, header x-company-id (empresa ativa), refresh automático em 401, cookie de refresh
    ├── hooks.ts    todos os useQuery/useMutation + useRealtime (socket → cache)
    ├── store.ts    zustand: sidebar, painel direito, empresa/número/status/tags/conversa selecionados, agrupar por atendente
    └── utils.ts    cn()
```

## Estado

- **Servidor** (conversas, mensagens, tags…): react-query. Chaves: `['conversations', filtros]`, `['messages', id]`, `['numbers']`, `['tags']`, `['quick-replies']`, `['usage']`, `['number-qr', id]`.
- **UI** (colunas, filtros, seleção): zustand com `persist` — sidebar recolhida, painel direito e número selecionado sobrevivem ao reload.
- **Token**: em memória (`lib/api.ts`), nunca em localStorage. O refresh está no cookie httpOnly; ao abrir o app, `(app)/layout.tsx` chama `/auth/refresh` para obter um access token novo.
- **Sessão expirada**: toda chamada autenticada passa por `api()` (inclusive upload — `FormData` dispensa o `Content-Type` JSON), que renova em 401 e repete uma vez. Se o refresh também falha, `sessionExpired()` leva para `/login?expirou=1&next=<rota>`: o login explica "Sua sessão expirou" e volta para a rota (só caminho interno). Nunca mostrar "token" ao usuário.
- **Socket e token**: se o servidor derruba o socket (token vencido na reconexão), `useRealtime` renova pelo mesmo `refresh()` e reconecta — o socket.io não reconecta sozinho após `io server disconnect`. O socket também é refeito quando o **cliente do token** muda (dono entrando/saindo de um cliente): ele entra na sala `tenant:<id>` só no handshake, e sem isso o dono impersonando não recebia mensagens nem status (enviado/entregue/lido).

## Tempo real

`useRealtime()` (em `hooks.ts`) abre o socket com `auth: { token }` e:
- `message` → insere/atualiza no cache `['messages', conversationId]`. Também é por aqui que chega a mudança de status (webhook de entrega/leitura): a mensagem vem inteira e o `StatusIcon` da bolha troca sozinho — 🕒 enviando, ✓ enviada, ✓✓ entregue, ✓✓ ciano (`--tick-read`) lida, ⚠ falha (tooltip com o erro).
  - **Som de chegada** (`lib/message-sound.ts`): `message` com `direction: 'in'` toca um "plim" curto (Web Audio, sem arquivo). Só na primeira vez que o id aparece (status/reação reenviam a mesma mensagem), só se a mensagem tem até 2 min (reimportação de histórico não toca) e no máximo um a cada 1,5 s. Como o evento vai para o tenant inteiro, toca só para quem enxerga a conversa: ela está numa lista `['conversations']` em cache (já filtrada pela API) ou o `GET /conversations/:id` responde (o `ConversationScopeGuard` dá 404 fora do escopo de número/empresa/departamento). O navegador só libera áudio após um gesto na página: o primeiro clique/tecla destrava; antes disso não toca. **Desligar**: `soundMuted` no store `atendo-ui` (por navegador, como a aparência) — atalho no alto da lista de conversas (ícone de alto-falante, âmbar quando mudo) e Configurações → **Notificações** (interruptor + "Testar som" e "Testar alarme de transferência", que tocam na hora sem o intervalo mínimo, mesmo com o som desligado). Quando o Web Audio não está rodando (Safari "interrupted", contexto que não retomou), o som sai por um `<audio>` com o mesmo tom em WAV gerado no navegador — o teste usa sempre esse caminho, dentro do clique: antes ele esperava o `resume()` e ficava mudo quando o contexto não voltava `running`.
  - **Nota interna para mim** (`note_alert`, mesma sala): som do chat interno + cartão fixo âmbar no mesmo componente — ver *Menção* abaixo.
  - **Transferência para mim** (`transfer_alert`, sala `user:<tenant>:<usuário>` — só a pessoa que recebeu): alarme (três toques agudos, diferente do plim; respeita o som desligado) e aviso fixo no topo da tela (`components/layout/TransferAlert.tsx`) com "Abrir conversa", que só sai no clique. Quem transfere para si mesmo não recebe.
- `conversation` → invalida `['conversations']`, a conversa e `['kanban']`.
- `kanban` → invalida `['kanban']` e `['tags']` (colunas mudaram).
- `messages_cleared` → histórico limpo: invalida `['messages', conversationId]`. Mensagem apagada chega pelo próprio `message` (já com `deletedAt` e sem conteúdo) e vira o aviso "Mensagem apagada por…" na bolha ([Apagar mensagens](apagar-mensagens.md)).
- `typing` → grava `{state, at}` em `['typing', conversationId]` (`paused` limpa). Mensagem recebida (`message` com `direction: 'in'`) também limpa.
- `number` → guarda `qrCode` em `['number-qr', id]` e invalida `['numbers']`.
- **Queda e volta do socket**: na reconexão (`connect` depois do primeiro), invalida tudo que o socket mantém (`REALTIME_KEYS`: conversas, contagens, mensagens, kanban, números, chat interno, suporte…) — o que foi emitido enquanto estava fora não chega nunca, e antes só aparecia trocando de tela (ex.: abrir o Kanban). Quando o servidor recusa o socket (token vencido) ou o socket.io desiste (`connect_error` com `socket.active` false), renova o token e tenta de novo com espera crescente (2 s → 30 s, com sorteio de ±25%) até voltar — antes era uma tentativa só; refresh recusado com 401/403 (sessão encerrada) para de tentar. A recarga da volta é espalhada em até 5 s e só refaz as consultas que estão na tela (`invalidateQueries` com `refetchType: 'active'`, o padrão): num deploy, todos os painéis reconectam juntos e isso evita o pico. Vigia a cada 20 s, ao voltar a rede (`online`) e ao voltar para a aba. Fora por mais de 8 s, aparece a faixa "Sem conexão em tempo real — reconectando…" (`components/layout/RealtimeBanner.tsx`, estado em `useRealtimeStatus`).


## Menu lateral

Regra: **item que a pessoa não pode usar não aparece** (`components/layout/Sidebar.tsx`). Cada item espelha o que a API exige na tela dele:

- `need`: permissões do perfil de acesso — basta uma da lista;
- `feature`: recurso do plano (`@RequireFeature`) — sem ele o item some até para o admin;
- `tabs`: telas parecidas que **dividem um item** (`SECTION_TABS` em `components/layout/SectionTabs.tsx`).
  Cada tela mostra a barra de abas no topo (`<SectionTabs section="…" />`); cada aba tem o próprio
  `need`/`feature`. O item aparece se alguma aba for permitida e leva à primeira; com uma aba só, a
  barra some.

Os itens ficam em **grupos que abrem e fecham**, com recuo sob o título. A escolha fica salva no navegador (`useUI.closedNavGroups`, no `persist` do zustand): recarregar a página mantém. Por padrão todos começam abertos.
Todo grupo fecha, inclusive o da tela aberta (o título dele fica destacado enquanto fechado). Grupo fechado mostra a soma dos contadores (ex.: conversas
aguardando) no título. Menu recolhido (só ícones): todos os itens, com uma linha entre os grupos.

| Grupo | Item | Abas | Permissão | Recurso do plano |
|---|---|---|---|---|
| Atendimento | Conversas, Kanban | — | — | — |
| | Tickets | — | `tickets.*` (qualquer uma) | `tickets` |
| | Agenda | — | `agenda.manage` | `scheduling` |
| | Mensagens agendadas | — | `conversations.schedule_message` **ou** `conversations.view_all` | — |
| | Contatos | — | — | — |
| | Tags | — | `tags.manage` | — |
| Automação | Fluxos | Fluxos · Agentes de IA | `flows.manage` nas duas (disparar fluxo na conversa não depende do item) | `flows` · `ai_flows` |
| | Respostas | — | — | — |
| | Transmissões | — | `campaigns.manage` | `campaigns` |
| Gestão | Relatórios | Relatórios · Pesquisas de satisfação | `reports.view` · `settings.manage` | — · `satisfaction_surveys` |
| | Equipe | — | `team.manage` | — |
| | Escalas e plantões | abas próprias (`EscalasTabs`) | `team.manage` **ou** `settings.manage` — abre na 1ª aba permitida | — |
| Conta | Configurações | Plano e uso entra como aba na barra de Configurações (link para `/plano`) | Plano: `billing.manage` | — |

Dono do sistema ganha o grupo "Dono do sistema" antes de Conta (Conta é sempre o último); parceiro (VogoPartner) vê só o portal dele.
Enquanto o plano carrega, os itens com `feature` aparecem (sumir e voltar pisca o menu). Item novo no menu entra nesta tabela.

## Feedback de carregamento

Regra: **nenhuma ação fica sem resposta visual**.

| Situação | O que o usuário vê | Onde |
|---|---|---|
| Clicou num item do menu | Item muda para ativo na hora e pulsa; barra verde fina no topo avança até a rota trocar | `Sidebar` + `layout/NavigationProgress.tsx` (zustand `useNav`) |
| Rota ainda compilando/carregando | Esqueleto genérico de página | `app/(app)/loading.tsx` |
| Dados da tela carregando | Esqueleto específico (linhas, cards, conversas, bolhas) | `components/ui/Skeleton.tsx`, usado com `query.isLoading` |
| Lista refazendo fetch em segundo plano | Linha fina pulsando acima da lista | `ConversationList` (`isFetching`) |
| Lista com mais de 50 conversas | Rolar até o fim busca a próxima página ("Carregando mais conversas…" / "Carregar mais") | `useOlderConversations` — a 1ª página fica no cache `['conversations']` (tempo real); as seguintes vêm por `cursor` fora dele, sem repetir o que está na 1ª; trocar filtro/aba recomeça |
| Troca de tela concluída | Conteúdo entra com fade de 180 ms | `.animate-fade-in` em `globals.css`, `key={pathname}` no layout |
| Restaurando sessão ao abrir o app | Spinner "Entrando…" | `app/(app)/layout.tsx` |
| Qualquer botão que chama a API | `Button` com `loading={mutation.isPending}`: spinner, desabilitado, texto opcional ("Gerando QR…") | `components/ui/Button.tsx` — **obrigatório** em ação nova |
| Confirmação destrutiva | `ConfirmDialog` aceita `onConfirm` async: spinner no botão, só fecha se der certo | `components/ui/Confirm.tsx` |
| Conectar (QR) | Modal abre imediatamente com placeholder "Gerando QR code…"; QR entra quando a API responde | `numeros/page.tsx` + `QrModal` |

**Densidade**: menu 208px (52px recolhido), lista de conversas 320–350px, painel de respostas 288px; linhas de conversa `py-2`, cabeçalhos 48px, texto base 13px nas áreas densas. Páginas administrativas com `p-4 md:p-6`.

Em **dev** o Next compila cada rota no primeiro acesso, por isso a primeira troca de tela demora alguns segundos; em produção (`pnpm build && pnpm start`) é quase instantâneo e os links são pré-carregados.

## Tema e cores

Dois temas, escolhidos no rodapé do menu (claro / escuro / sistema), aplicados pela classe `dark` no `<html>` antes do primeiro paint (script inline em `app/layout.tsx`, preferência em `localStorage` via `lib/theme.ts`).

| | Claro — "Semáforo" | Escuro — "Sala de controle" |
|---|---|---|
| Ideia | Menu azul-ardósia, área clara, status como faixa cheia | Painel slate suave, cores de estado luminosas, fundo do chat liso em grafite zinc-900, recebido zinc-800, enviado blue-600 |
| Ação (`accent`) | azul `#2f5bea` | azul `#3b9eff` |
| Aguardando / Atendendo / Encerrado | laranja / azul / cinza | âmbar / turquesa / cinza |
| Balão de saída | azul sólido, texto branco | azul-marinho |

**Tokens** vivem em `app/globals.css` (`:root` = claro, `.dark` = escuro) e são expostos como cores do Tailwind em `tailwind.config.ts`. Regra: **componente nunca usa hex nem `gray-*`/`red-*`** — usa os tokens:

| Uso | Classes |
|---|---|
| Superfícies | `bg-canvas` (fundo da página), `bg-panel` (cartões/listas), `bg-field` (inputs/chips), `border-line` |
| Texto | `text-ink` (principal), `text-muted` (secundário), `text-faint` (terciário) |
| Ação | `bg-accent`, `hover:bg-accent-hover`, `bg-accent-soft`, `text-accent-ink` |
| Menu | `bg-side`, `text-side-ink`, `bg-side-on` |
| Status da conversa | `wait` / `prog` / `done` (+ `-soft`) — ver `STATUS_META` em `ConversationList.tsx` |
| Semânticas | `ok`, `warn`, `danger` (+ `-soft`, `-ink`) |
| Provider | `meta-soft`/`meta-ink` (oficial), `evo-soft`/`evo-ink` (QR) |
| Chat | `bg-chat-in`/`bg-chat-out` e `text-chat-*-ink`; fundo `.chat-bg`. Claro: fundo zinc-100, recebido branco com contorno `--bub-in-line` (zinc-200/60), enviado blue-600. Escuro: fundo zinc-900, recebido zinc-800, enviado blue-600 |

**Transparência em token** (`bg-muted/30`, `ring-accent/40`…) funciona porque `tailwind.config.ts` expõe cada token como `color-mix(in srgb, var(--x) calc(<alpha-value> * 100%), transparent)`. Antes era só `var(--x)`, e o Tailwind 3 não sabe aplicar `/NN` nisso: a classe não era gerada e ~60 usos no app não faziam nada (inclusive a onda do áudio recebido, que sumia). Se mudar o helper `v()`, mantenha o `<alpha-value>`.

Cores de **tag** são escolhidas pelo usuário (hex no banco) e aplicadas com `color-mix` para o fundo suave — funcionam nos dois temas. Como texto, borda ou bolinha, a cor de tag, **motivo** e departamento passa por `readableColor` (`lib/utils.ts`): cor muito escura (luminância < 0,05, ex. preto) ou muito clara (> 0,8, ex. branco) vira `var(--ink)` — escura no tema claro, clara no noturno — para não sumir. Na lista de Configurações a bolinha mostra a cor real com contorno (`ring-line-strong`). Em 13/11/2026, 799 de 1.028 motivos em prod eram `#000000`. Avatar: cor estável por telefone (`lib/avatar.ts`). Foto ampliada: no cabeçalho do chat e na ficha do contato o avatar é clicável (`ZoomableAvatar`, dica "Clique para ampliar") e abre o `AvatarViewer` (`components/chat/AvatarViewer.tsx`) — foto grande ou, sem foto/URL expirada, a inicial grande com "Sem foto de perfil"; nome e telefone formatado embaixo; fecha com Esc (só ele, mesmo aberto dentro da ficha), clique fora ou X. Portal com `z-[60]`, animação em CSS (`.avatar-in/.avatar-out`, respeita `prefers-reduced-motion`). Na lista de conversas não: a linha inteira já é um botão.

**Tipografia**: Sora (marca, títulos — `font-display`), Source Sans 3 (interface — padrão), IBM Plex Mono (horários, contadores, telefones — `font-mono` + `.tnum`). Carregadas por `next/font`.

## Sinalização de estado (o que o olho lê primeiro)

- Filtros com **contador** por status (`GET /conversations/counts`), atualizado por socket.
- Cada conversa tem **faixa lateral** com a cor do status; conversa selecionada em `accent-soft`.
- Badge de **não-lidas** em `accent`; nome em negrito quando há não-lidas.
- Seletor de número mostra **ponto de conexão** (verde/âmbar) e **badge do provider** (Oficial/QR).
- Cabeçalho do chat: **pill de status** com a mesma cor da faixa.
- Menu: item *Conversas* com badge laranja = quantas aguardando.

Em **/respostas** e em **/fluxos** há seleção múltipla (checkbox por item, por pasta nas respostas, e "selecionar todos") com **Duplicar** e **Exportar selecionados** — um arquivo só —, além de duplicar/exportar um item pelos ícones da linha e **Importar** no cabeçalho (aceita o arquivo individual ou o lote). Os dois módulos usam o mesmo formato e comportamento; ver [10](10-fluxos-de-automacao.md#replicar-um-fluxo) e [07](07-api.md).

Em **/respostas** a ordem é manual: pastas e respostas se reordenam arrastando pela alça ou pelas **setas ↑↓** de cada linha (uma posição por clique — funciona no celular e pelo teclado); as **Chaves Pix** da mesma tela têm as setas. A ordem é a mesma do painel do chat.

Em **/respostas** as pastas também abrem e fecham, e o que fica guardado são as **fechadas**. O painel do chat segue a mesma regra (`pastas-respostas-fechadas`): as pastas **nascem abertas** (pasta nova também) e só fica fechada a que o atendente fechou — antes nasciam fechadas e cada sessão começava com um clique a mais por pasta.

**Chaves Pix** (`components/settings/PixKeysSection`, no fim de /respostas; editar exige `quick_replies.manage`): título ("Pix Matriz - CNPJ"), tipo (CPF, CNPJ, e-mail, telefone, aleatória), chave e nome do recebedor (vazio = título). No painel do chat viram a pasta **Pix**; clicar envia na hora (`pixKeyId` no `POST /conversations/:id/messages`) e sai como texto (título, tipo e chave); com `EVOLUTION_PIX_BUTTON` ligado, sai como cartão **Copiar chave Pix** e a bolha mostra o cartão. Fora do modo de responder, entra no campo como texto.

## Seleção em massa (lista de conversas)

Botão **Selecionar** acima da lista liga o modo: cada linha ganha caixa de marcação, clicar marca em vez de abrir, e a barra traz *Todos (n)*, a contagem e **Encerrar**.

Duas decisões que não são estéticas:
- **Trocar de filtro limpa a seleção** (`useEffect` em status/número/origem/atendente). Encerrar em massa o que saiu da tela é fechar no escuro, e não há como desfazer trinta de uma vez.
- **Só vale o que está visível** (`marcadosVisiveis`): o que foi marcado e sumiu do filtro não entra no pedido.

No encerramento individual (`CloseModal`), **Comprou** abre em **lista de itens** (por linha: valor de largura fixa à esquerda, descrição flexível, lixeira — o modal alarga para `max-w-2xl` nesse modo, "+ Adicionar item", total somado na hora) e vai como `items`; o link "Mudar para campo de texto livre" volta ao formato antigo (descrição em bloco + total digitado). **Resultado obrigatório** (Comprou ou Não comprou — não há mais "Sem resultado" nem resultado pré-marcado) e **Comprou exige valor** (total > 0; item só com valor vale) — o Encerrar não sai e o aviso aparece em vermelho (a API recusa do mesmo jeito). **Tags** são opcionais nos dois. O encerramento em massa é sempre "Não comprou". O rodapé (Cancelar / **Encerrar**, verde) fica grudado no fim do modal: com muitos itens o corpo rola e o botão continua à vista. No cabeçalho da conversa, **Encerrar** é verde (`Button variant="success"`), com texto sempre visível, e é a primeira das ações (no fim da fila ia para a segunda linha ou ficava atrás do painel da direita). **Observação (opcional)** fica por último, abaixo do seletor de fluxo a disparar.

Campos em R$ usam `components/ui/MoneyInput` (máscara de caixa: dígitos entram pela direita, exibe "1.500,00", trabalha com `number`). Está no encerramento (itens e valor livre) e no formulário de plano (mensalidade/anuidade, custo, excedentes, teto de IA; R$ por mensagem e por interação de IA com 3 casas).

**Layout dos modais de encerramento** (`CloseModal`, `BulkCloseModal`): cada bloco usa `Secao` — rótulo, "opcional" quando cabe, a explicação **logo abaixo do rótulo** (antes vinha depois do campo e parecia do bloco seguinte) e então o campo; blocos separados por linha. Resultado em dois botões de mesma largura. Itens da venda com cabeçalho de colunas (Valor / Produto ou serviço) e total no rodapé; a troca lista ↔ texto livre fica à direita do título. Ordem dos blocos: Resultado → venda (se Comprou) → tags → fluxo → observação.

**Motivo do encerramento** (`CloseReasonField`, nos dois modais): logo depois do resultado (e da venda), um botão por motivo da lista da empresa que vale para o resultado escolhido — mesmo visual das tags (cor, bolinha que vira ✓). Um só; obrigatório quando há motivo para o resultado (aviso em vermelho; a API confere igual). Trocar o resultado limpa o motivo que não vale. Lista em Configurações → Atendimento → **Encerramento** (`ClosingSection` → `ReasonsList`): nome editável na linha, cor, em qual resultado aparece (Comprou / Não comprou / Os dois), arrastar para ordenar, excluir (= desativar).

**Último encerramento** (`components/chat/LastClose.tsx`): faixa no topo da conversa, acima das tags (`LastCloseBar`: data, resultado, motivo) — fica depois de reabrir. Na lista, aba **Encerrado**: resultado + motivo **no lugar** das tags; nas outras abas, com o filtro de último encerramento ligado, vai **junto** das tags em cada linha (`LastCloseInline`) — mostra que todas são, por exemplo, "Não comprou · Achou caro". Filtro no painel de filtros: "Último encerramento" (Qualquer / Comprou / Não comprou + motivo), vale em todas as abas (`closeFilter` no store). Tags da conversa são do atendimento: saem ao encerrar (ficam no histórico); por isso o rótulo "Conversa" explica isso no tooltip.

**Tags do encerramento** (`CloseTagsField`, nos dois modais; opcional, some quando não há tag marcada para o resultado): Aparecem só as marcadas em Tags para o **resultado escolhido** (`showOnWon` para Comprou, `showOnLost` para Não comprou); trocar o resultado tira as escolhidas que não valem para o novo. Um **botão por tag** (um clique liga/desliga): borda e texto na cor da tag, fundo com a cor bem transparente (`color-mix`, 8%), bolinha cheia na cor à esquerda (escolhida: cresce e ganha ✓ branco dentro, borda cheia, fundo 22%, negrito). Com mais de 12 tags aparece um campo para filtrar. Sem nenhuma para o resultado, aviso curto com link para Tags. As escolhidas entram na conversa e ficam no evento `closed`; em Relatórios › Vendas o card **Não comprou, por tag** conta os "Não comprou" por tag. A lista de motivos em Configurações saiu: tag se cria e colore em **Tags**.

**Modal de encerrar compacto** (`CloseModal`): resultado (dois botões) → venda (Comprou: linhas valor + produto, "+ Item", "Texto livre" e total numa linha só; a lixeira só aparece com mais de um item) → tags → linha com **Fluxo** (select pequeno; o padrão do resultado vem marcado "(padrão)") e **+ Observação** (o campo só abre ao clicar). As explicações longas de cada bloco saíram; ficam só os avisos de erro. Largura `max-w-md`, `max-w-xl` com a lista de itens.

**Tela de Tags em escala** (`app/(app)/tags/page.tsx`): busca por nome e filtros com contagem (Todas, Kanban, Comprou, Não comprou, **Sem uso** — nenhuma conversa nem contato, para limpar). Colunas **Comprou** e **Não comprou** ("Aparece ao encerrar") com um interruptor cada. Para quem tem `tags.manage`: **alça de arrastar** ao lado do checkbox (reordena a lista inteira = colunas do Kanban, `PATCH /tags/order`, otimista; só com busca e filtro limpos), checkbox por linha e **selecionar todos** na barra (vale para o que a busca/filtro mostra; tag excluída sai da seleção), com **Encerramento ▾** (Mostrar/Tirar em Comprou e em Não comprou), Pôr/Tirar do Kanban, Cor e **Excluir** (confirmação com nomes e quantas conversas perdem a tag) — `PATCH /tags/bulk` e `POST /tags/bulk-delete`. **Cor**: clicar na bolinha da linha abre a paleta e salva na hora (sem abrir o editar); em todo lugar há também a **cor livre** (seletor do navegador — nos popovers que salvam na hora, só com "Aplicar", porque ele dispara a cada arrastada). **Criar várias**: uma por linha (ou `;`) e flags para todas; cada nome aparece com a **paleta à vista na própria linha** (um clique escolhe a cor dela; cor livre também); **Cor padrão** vale para as que não foram coloridas uma a uma (não apaga as escolhidas); **Variar cores** distribui a paleta como ponto de partida e **Todas na cor padrão** desfaz. Os blocos de cor não usam `Field` (que é `<label>`: clicar no título acionava a 1ª cor da paleta). As que já existem aparecem apagadas com "já existe" e não são enviadas (`POST /tags/bulk` com `items: {name, color}`).

**Não gerar relatório** (nome na tela do encerramento interno desde 01/12/2026; `InternalCloseToggle`, em `CloseModal` e `BulkCloseModal`): caixa no topo, só para quem tem `conversations.close_internal` (`useCan`). Marcada, some o resultado/venda/tags/fluxo e ficam só os motivos internos (`reasonsFor(…, 'internal')`); envia `internal: true`. O motivo com "Exige tag" mostra o aviso embaixo (a API confere). Em Configurações → Encerramento cada motivo tem "Tag"/"Exige tag" e a opção "Interno (fora dos relatórios)" no select de resultado. A auditoria de quem usou fica em **Relatórios → Atendimentos internos** (`/relatorios/atendimentos-internos`, só `profiles.manage`; `GET /audit-logs` com período e "quem encerrou"; "Abrir" leva à conversa). Morava em Configurações → Encerramento — relatório não é configuração. O filtro de motivo da auditoria de atendimentos esconde os internos (eles não aparecem lá).

Com o resultado negativo (`lost`, rótulo da empresa em `useOutcomeLabels().lost`), um campo **Observação** (opcional, texto livre, o contato não vê) aparece logo abaixo do motivo e vai como `closeNote`. O texto é neutro (não fala em compra): empresa sem venda usa outro nome para o resultado.

O modal em massa é sempre "Não comprou" (tags opcionais, aplicadas a todos), não pede valor de venda nem dispara fluxo — ver `BulkCloseModal`, o porquê está no cabeçalho do arquivo. A resposta traz `ignored`, e o toast diz o número: alguém da equipe pode ter encerrado no meio do caminho.

## Marca

A logo fica em `apps/web/public/marca/`, em três recortes: `vogo.png` (original, fundo claro), `vogo-escuro.png` (texto em branco, para o menu lateral, que é escuro nos dois temas) e `vogo-icone.png` (só o robô, para o menu recolhido). A versão escura é gerada do original clareando os pixels **sem cor** — o vermelho da marca fica intacto e o "CHAT", que é preto, sumiria no fundo do menu.

Login e telas de convite/recuperação usam a logo horizontal (`MarcaHorizontal`, `components/ui/Marca.tsx`): `vogo-horizontal.png` no tema claro e `vogo-horizontal-escuro.png` no escuro (gerada da clara clareando os pixels sem cor; bordas transparentes cortadas).

### Marcas próprias (white-label)

O painel pode servir outras marcas (vertentes) com o mesmo código — logo, cores, nome e favicon por domínio ou por deploy. Tudo em [19 — Marcas e vertentes](19-marcas-e-vertentes.md). Regra para o front: nome do produto sai de `useBrand().brandName` e logo dos componentes de `components/ui/Marca.tsx`, nunca fixo.

## Cabeçalho do chat

`flex-wrap`: a largura disponível ali não depende do tamanho da tela e sim de o painel da direita estar aberto. Com ele aberto, as ações estouravam e o **Encerrar ficava escondido atrás da borda do painel** (medido: conteúdo de 608px numa caixa de 594px). Esconder botão por breakpoint não resolveria — o breakpoint não sabe do painel.

O botão de recolher o painel saiu daqui: ele já existe no topo do próprio painel, e ter os dois era duplicata.

## Não lidas e tempo real

A rota `POST /conversations/:id/read` existia desde o começo e **ninguém a chamava**: o balão de não lidas aparecia e nunca mais saía. Agora abrir a conversa marca como lida (otimista no cache, para não piscar).

**Marcar como não lida** (`useMarkUnread` → `PATCH /conversations/:id/unread`): no card da lista, clique direito ou os três pontos do hover abrem um menu com *Marcar como não lida* (ou *Marcar como lida*, se já houver não lidas). Na conversa, as mensagens recebidas ganham a ação ✉ *Marcar como não lida a partir daqui*. O badge aparece na hora (otimista) e o número exato vem da resposta; os outros atendentes recebem pelo socket. Se a conversa marcada é a que está aberta, ela **fecha** (fora do Kanban) — aberta, o efeito de "abriu = leu" a marcaria como lida de novo na próxima mensagem. O contato não fica sabendo: o recibo de leitura que já saiu não volta.

O socket do tempo real era criado num `useEffect` que desistia quando ainda não havia token — e o token chega depois, de uma chamada de refresh. Quando a corrida dava errado, o socket **nunca** era criado e o painel só recebia mensagem nova depois de um F5. `setAccessToken` agora avisa quem estiver esperando (`onAccessToken`), e o efeito refaz a conexão quando o token aparece.

### Abrir onde começam as não lidas

Como no WhatsApp: com não lidas, a conversa abre na faixa **"N mensagens não lidas"**, com a
primeira não lida logo abaixo. Sem não lidas, abre no fim, como antes (02/12/2026).

| Regra | Onde |
|---|---|
| O número vem do `unreadCount` da lista (ou do cartão do Kanban), lido **na renderização em que a conversa abre**, antes do "abriu = leu" zerar. Fica congelado até trocar de conversa, e a faixa também | `useNaoLidas` |
| Conta como não lida o que o servidor conta: recebida (`direction: 'in'`), sem nota interna nem aviso de grupo (`type: 'system'`) | `useNaoLidas` |
| Não lidas além da primeira página (50): busca as anteriores até achar a primeira, no máximo 6 páginas (300 mensagens). Passando disso, a faixa vai na mais antiga carregada. A tela só se posiciona depois de achar | `useNaoLidas`, `useLayoutEffect` do `ChatPane` |
| Abrindo na faixa, o chat **não** fica colado no fim: mensagem nova não arrasta a pessoa para baixo | `ChatPane` (`noFim`) |

### Botões de ir ao fim e de menção

No canto de baixo da área das mensagens, numa faixa `sticky bottom-0` de altura zero (mesmo truque
do selo do dia), aparecem dois botões (`ChatJumpButtons`, estado em `useChatJumps`):

- **Seta para baixo**: aparece quando a pessoa está a mais de 150 px do fim. Leva ao fim com
  rolagem suave e volta a acompanhar as mensagens novas. O número é quanta mensagem **recebida**
  chegou enquanto ela estava lá em cima; zera ao chegar no fim.
- **"@"**: só em grupo. Aparece quando há mensagem que menciona **o número da conversa** com @
  (`mentionsMe`, [Grupos → Menções](grupos.md#menções)) entre as não lidas ao abrir ou chegada
  depois, e que ainda não passou pela tela. Cada clique vai à próxima (centraliza e destaca, como
  a citação). A que passou pela tela ao rolar some da conta.

## Recolher os dois painéis

O menu da esquerda e o painel da direita recolhem pelo **próprio topo**, cada um com o botão na sua borda interna — quem quer mais espaço para a conversa fecha de onde está olhando.

Fechado, o painel da direita deixa uma **faixa de 36px com o botão de abrir**, do mesmo jeito que o menu recolhido mantém o dele. Sem essa faixa havia um beco: o outro botão de reabrir vive no cabeçalho do chat, que só existe com uma conversa aberta, então fechar o painel na tela de "selecione uma conversa" deixava a pessoa sem nenhuma forma de trazê-lo de volta. O botão do cabeçalho continua, porque é o caminho natural de quem está lendo uma conversa.

O estado fica guardado (`atendo-ui`), junto com o do menu da esquerda.

## Painel direito: dados da conversa

Abaixo das abas Mensagens/Fluxos, um bloco com nome, primeiro nome, telefone, e-mail, endereço, **os campos livres da ficha do contato** (data como dd/mm/aaaa) e atendente. Clicar insere o valor no campo de mensagem **já resolvido** (vai "Tiago", não `{{contact.name}}`); o ícone ao lado copia. Campo sem valor não aparece.

Serve para o que acontece o tempo todo no atendimento: precisar do e-mail ou do telefone no meio da frase e ter que abrir a ficha, ler, lembrar e voltar — ou digitar de cabeça e errar. O bloco fecha, porque divide espaço com a lista de respostas.

## Conversa longa (carregar o passado)

`useMessages` é `useInfiniteQuery`: abre no fim e busca páginas de 50 para trás quando a pessoa chega perto do topo. Nada é apagado no banco — o que não dá é baixar dois anos de conversa antes de mostrar a primeira mensagem.

Três comportamentos de rolagem, e tratá-los como um só é o que faz o chat pular sozinho:
- **carregou o passado**: a altura é medida *antes* do pedido e recomposta depois, em `useLayoutEffect`, para a pessoa continuar exatamente onde estava;
- **abriu/trocou de conversa**: vai para o fim na hora, sempre — a posição da conversa anterior é esquecida. Esse recomeço fica no próprio `useLayoutEffect`: num `useEffect` ele rodava *depois* da rolagem e a conversa nova abria parada no meio;
- **chegou mensagem com a pessoa no fim**: rola suave até ela;
- **a pessoa está lendo o passado**: não é arrastada para baixo porque o contato respondeu.

"Está no fim" (`noFim`) só é desligado quando a rolagem **sobe**. A rolagem automática sempre desce, e uma imagem que carrega entre o `scrollTop = scrollHeight` e o evento de scroll aumentava a distância até o fim e desligava o acompanhamento — o chat parava no meio, sobretudo no mini-chat do Kanban (imagens já em cache). Kanban e tela de conversas usam o mesmo `ChatPane`, então valem as mesmas regras.

Há ainda um `ResizeObserver`, para o caso de a bolha crescer depois (imagem que carrega, player de áudio que monta). Ele não substitui o efeito acima: **não dispara quando o elemento só é criado**, apenas quando muda de tamanho — foi o que fez a conversa abrir parada no topo na primeira tentativa.

**Ordem da timeline**: pelo horário da mensagem no WhatsApp (`createdAt`), não pela ordem de chegada. O socket insere cada mensagem nova no topo da página 0 e, quando o número reconecta, a Evolution entrega o atraso fora de ordem — por isso `mensagensEmOrdem` reordena (sort estável: empate no mesmo segundo fica na ordem de chegada). A API pagina por `createdAt desc, queueSeq desc` pelo mesmo motivo.

## Filtros da lista

Os três botões de status seguem a ordem de mercado: **Atendendo | Aguardando | Encerrado** (o que já é meu, depois a fila, depois o histórico). A tela **abre sempre em Aguardando** — a aba escolhida não é lembrada entre visitas (`status` fora do `partialize` do `useUI`). Busca e os três botões de status ficam sempre à vista. **A busca procura em todas as abas** (`everywhere=1` em `GET /conversations`): com texto no campo, a lista vira o resultado da busca — Aguardando, Atendendo e Encerrado juntos, pela última mensagem, cada card com o selo da aba em que o contato está; sem acento e sem diferença de maiúsculas ("tiago" acha "Tiago", "lucia" acha "Lúcia"). Esc ou o × limpam e a lista volta à aba. Antes a busca ficava presa à aba aberta e era preciso saber onde o contato estava (26/11/2026). **Conversa encerrada** não tem dono para o rodapé: o `assignee` que sobra é só quem atendeu por último (`ownedByOther` ignora encerrada); o rodapé diz "Atendimento encerrado (atendido por Fulano)" e o botão **Novo atendimento** reabre em Atendendo com quem clicou. Antes o rodapé dizia "Fulano está atendendo esta conversa" e quem chegava depois não conseguia responder; **tag, origem, ordem e atendente entram atrás do ícone de filtro**, porque são ajuste ocasional e ocupavam quatro faixas fixas no alto — espaço que a fila precisa mais (a lista começava 70px mais abaixo). O seletor de atendente (quem tem `conversations.view_all`) aparece em *Atendendo* e em *Encerradas*; nesta, para auditar o histórico por consultor, lista também inativos e tem **Sem consultor** (`assigneeId=none`, que volta a "todos" ao sair da aba). O botão de agrupar por atendente vale em qualquer aba.

O ícone mostra **um contador quando há filtro ligado**, e aparece "Limpar filtros". Sem esse aviso, esconder filtro vira armadilha: a lista some e ninguém lembra por quê.

## Fila por tempo de espera

Cada conversa aberta mostra **há quanto tempo está sem resposta** (`awaitingSince`), com a cor subindo junto com o atraso (até 15min neutro, 15–60min âmbar, acima de 1h vermelho). Conversa já respondida ou encerrada não mostra nada: selo em tudo vira ruído e ninguém repara nos vermelhos.

Selo **📱 Celular** (âmbar): conversa em Aguardando, sem dono, cuja última resposta saiu pelo **celular** da loja, fora do painel (`deviceReplyAt`, ver [06 › conversations](06-modelo-de-dados.md)). O celular não diz quem respondeu, então alguém precisa assumir pelo painel. Some quando o contato volta a escrever, quando alguém assume ou quando o status muda.
Essas conversas **continuam na fila**: contam no número de Aguardando (aba e menu lateral) e ficam na lista junto com as outras, só com o selo. Entre 12/11 e 18/11/2026 elas saíam da contagem e iam para uma seção recolhível no fim ("Sem atendente · Respondidas pelo celular"); na prática ninguém abria a seção, ninguém assumia e o contato ficava sem atendimento, então a separação foi desfeita.

As **conversas livres** (grupos e isentos sem dono, `isFreeChat`) que a aba Atendendo mostra junto vão para a seção recolhível **"Grupos e conversas livres"**, no fim. Antes elas caíam em "Sem atendente · Fila" (na Portaria da ID eram 4 grupos) e pareciam gente esperando. Isso vale na lista comum (menos na aba Livres, onde tudo é livre) e no modo agrupado por atendente, onde a seção fica depois da Fila.

O chip **Esperando há mais tempo** reordena a lista (`sort=waiting`), e a escolha fica guardada. Um `setInterval` só, no componente da lista, mantém os selos atualizados — um por linha seriam cinquenta relógios, e sem nenhum o "5min" continuaria dizendo 5min duas horas depois.

O rótulo do número saiu da faixa de tags e foi para a linha da hora: embaixo, ele acrescentava uma faixa inteira só por estar vendo "todos os números", e a lista ficava com o dobro da altura. Agora a linha mede o mesmo nos dois casos (medido: 58px).

Esse rótulo é o `ChannelBadge` (`components/chat/ChannelBadge.tsx`, antigo `NumberBadge`): pílula com fundo suave na **cor do número**, ícone do WhatsApp e nome em negrito. O texto é a cor misturada com `--ink` (`color-mix`) para continuar legível em cor clara e no tema escuro. Cor ausente ou fora de `#RRGGBB` cai no verde `#25D366`; cor dinâmica vai sempre por `style` (Tailwind não gera classe em runtime). Número desconectado ganha um ponto vermelho. `formatPhone` tira sufixo de JID (`@s.whatsapp.net`) e formata BR como `+55 DD XXXXX-XXXX`.

O canal aparece na **lista**: selo sempre visível (mesmo filtrando um número) + faixa de 4px na cor do canal na **borda direita** da linha — a esquerda já é do semáforo de status. Dentro do chat não há selo de canal (o do cabeçalho sobrepunha o nome e a faixa "Enviando via" acima do campo foi retirada a pedido). Número desconectado troca o composer por um alerta vermelho e bloqueia o envio.

O envio manda `expectedNumberId` (o canal mostrado). Se a conversa mudou de número, a API responde 409 `number_changed` sem enviar: o `useSendMessage` recarrega a conversa e a tela mostra o toast com o canal novo, com o texto devolvido ao campo. `api()` lança `ApiError` (`status` + `code`) para a tela reagir pelo código, não pelo texto.

A cor é escolhida no card do número em *Números* (paleta das tags).

## Aparência do chat

O fundo era cinza chapado — e chapado é o que faz a tela parecer sem vida: os balões flutuam num vazio e a conversa não ganha lugar. Agora tem um ponto discreto a cada 18px (de perto quase não se vê, de longe o olho sente), o balão enviado tem degradê curto e sombra de contato, e os cantos ficaram mais arredondados.

**Separador de dia** entre as mensagens: "Hoje", "Ontem", o dia da semana dentro dos últimos sete dias e a data (`17/10`; `17/10/2025` em outro ano) depois disso. **Selo flutuante**: rolando, um selo fixo no topo central da conversa mostra o dia das mensagens que estão lá em cima (o último separador que já passou do topo, `data-dia`), como no WhatsApp; parado por 1,2 s, ele some. Sem ele a conversa é um rolo contínuo — o atendente lê "às 14:20" e não sabe se foi hoje ou há três semanas, e essa diferença muda o que ele responde.

## Responder mensagem (citação)

O botão aparece no hover, **fora** da bolha, para não roubar espaço do texto, e só em mensagem com `externalId` (pendente/falha/nota interna não têm o que citar). Escolhida a mensagem, uma faixa acima do campo mostra "Respondendo a você" / "Respondendo a <nome do contato>" e o resumo, com **X** para cancelar; enviar (texto ou anexo) manda o `quotedExternalId` e limpa a faixa. Trocar de conversa também limpa.

**Arrastar para responder** (03/12/2026): no celular/tablet, arrastar a bolha para a direita responde, como no WhatsApp (`useArrastarParaResponder` em `MessageBubble.tsx`). A bolha acompanha o dedo até 96 px, o ícone de responder aparece ao lado e, passado o ponto (64 px), o aparelho vibra de leve; soltar ali abre a faixa "Respondendo a…". Só com toque/caneta: com o mouse, arrastar sobre o texto continua selecionando. O gesto só pega se começar claramente para o lado (`touch-action: pan-y` deixa a rolagem vertical com o navegador).

**Foco no campo depois da ação** (`focarCampo` em `ChatPane.tsx`): o que leva a digitar em seguida devolve o teclado ao campo da mensagem, com o cursor no fim — responder (botão ou arrasto; na nota interna, volta para *Mensagem para o cliente*), cancelar a resposta (X), enviar pelo botão, resposta rápida (enviada ou só inserida), figurinha, orçamento/link de pagamento enviado, mensagem agendada, texto ou mídia inseridos pelo painel/copiloto e **Assumir** (cabeçalho e faixa "X está atendendo"). Na nota interna, enviar a nota devolve o foco à nota. Em tela de toque só o *responder* foca (é a única ação em que a pessoa vai digitar); nas outras o teclado taparia a conversa. Já existiam: abrir a conversa, alternar nota ⇄ mensagem, fechar a prévia de anexo e escolher no `/`.

Dentro da bolha, a caixa de citação (`Citacao` em `ChatPane.tsx`) usa primeiro o `message.quoted` que a API já resolve (`preview` e `authorName`; autor nulo vira "Você" na enviada e o nome do contato — ou `+telefone` — na recebida). Sem ele, cai nas origens antigas, nesta ordem: a mensagem que temos no histórico, o texto que o provider mandou junto (`quotedPreview`) e um rótulo genérico.

O resumo vem de `messagePreview` (shared): texto puro, ou o ícone do tipo na frente da legenda (`📷 Promoção`), ou só o rótulo da mídia (`📷 Foto`, `🎤 Áudio`, `📄 nome.pdf`) — o mesmo resumo da lista de conversas.

Com `quoted.messageId` a caixa é clicável: rola até a bolha citada (`id="msg-<id>"`) e a destaca por um instante. Se ela ainda não foi carregada (paginação), um aviso pede para rolar para cima.

**Resposta a status (os "stories")** é o motivo de a segunda origem existir: o status não é mensagem da conversa e some em 24h. O conteúdo citado é guardado no momento em que a resposta chega, então meses depois a conversa ainda mostra o selo **"Respondido do seu Stories"** e *"📷 Foto: Promoção 20%"* em cima do "quero esse". Quando o status era foto/vídeo, a miniatura aparece ao lado (`quoted.mediaUrl`) e o bloco inteiro abre no `MediaViewerModal` — a mídia do status entra na lista de mídias da conversa logo antes da mensagem que responde. Enquanto o worker baixa (`quoted.mediaType` preenchido sem `mediaUrl`) e enquanto o navegador carrega a imagem, um spinner ocupa o lugar da miniatura. Só funciona no provider QR; a API oficial da Meta não entrega status.

## Barra do composer

Os atalhos ficam **abaixo** do campo de texto, como no WhatsApp: a mão está no teclado, e atalho acima do texto obriga o olho a subir e voltar. Cada botão abre o seu menu ancorado ali mesmo (`ComposerBar`), que fecha com Esc ou clique fora.

Da esquerda para a direita: **clipe** (foto, vídeo, documento — antes esses três eram botões soltos acima *e* o clipe repetia os mesmos), **raio** = respostas rápidas (ícone do raio em todo o sistema), **fluxo** para disparar, **pausa** ⏸ (menu pausar / continuar de onde parou / cancelar fluxo, âmbar quando pausado — ver [fluxos › Pausar](fluxos.md#pausar-o-robô-na-conversa)), **relógio** ⏰ para agendar a mensagem (modal com data/hora; a faixa retrátil acima do campo lista as agendadas e permite cancelar — ver [Agendamento de mensagens](agendamento-de-mensagens.md)), **emoji**, **@** para mencionar a equipe e **A sublinhado** para assinatura. O copiloto de IA fica na ponta direita.

**`/` no campo abre as respostas rápidas** (`QuickReplyPopover`, em `ComposerBar.tsx`): digitar `/` no começo do texto ou depois de um espaço (URL e "1/2" não disparam) sobe um seletor colado ao campo, com a busca já focada (título, texto e pasta). ↑ ↓ navegam, Enter usa (mesmo caminho do painel: envia na hora no modo de responder, ou entra no campo), Esc ou clique fora fecham e devolvem a `/` ao texto onde foi digitada; Backspace com a busca vazia fecha e apaga a `/`. Sem nenhuma resposta cadastrada, a `/` é só uma barra. O menu do raio usa o mesmo seletor.

Os menus da barra (respostas rápidas, fluxos, menção…) têm altura máxima (`min(60vh, 26rem)`) e rolam por dentro — lista longa não sai pelo topo da tela. No menu de respostas a busca fica fixa no topo e **todas** as respostas aparecem (antes cortava em 8). O painel lateral de respostas/fluxos também rola dentro da própria coluna.

O campo de texto (resposta e nota) **cresce com o texto** (`useAutoResize`) até `max-h-40`; daí em diante rola por dentro, sem empurrar os botões.

O **resumo por IA** fica no cabeçalho do chat, como ícone ✨ ao lado de Transferir/Histórico, e abre um popover (antes virava uma faixa dentro da linha do cabeçalho e quebrava o alinhamento). Abrir sempre consulta a API, que devolve o cache se não chegou mensagem nova; o badge mostra há quanto tempo foi gerado e **Atualizar** força uma geração nova (cobra uma interação).

Emoji, menção e resposta rápida entram **no ponto do cursor**, não no fim: emoji no meio da frase é o caso comum. O menu de emoji **não fecha** ao escolher (dá para emendar vários) e não tira o foco do campo; fecha com Esc, clique fora ou no próprio botão.

**Colar imagem** (Ctrl/Cmd+V no campo): imagem no clipboard abre a mesma prévia do anexo (`MediaPreview`), com legenda e confirmação. Texto cola normal.

**Digitando**: `useTyping(conversationId)` lê `['typing', id]`. Enquanto houver estado, o cabeçalho troca a linha do telefone por "Fulano está digitando…"/"está gravando áudio…" e o fim da lista ganha um balão com três pontos em onda (`.typing-dot`). Se nenhum evento novo chegar em 5 s (`TYPING_TIMEOUT_MS`), o indicador some sozinho — o "parou" do WhatsApp às vezes não vem.

**Tipos de mensagem** (`components/chat/messages/`): `structuredBody(m)` decide o corpo da bolha pelo `m.content` — `ButtonsMessage` (texto + botões; "Copiar" copia o código/Pix para o atendente e `url` abre o link. Na mensagem **enviada**, resposta/ligação são só prévia do que o contato vê. Na **recebida** — outra empresa mandou "Ativar conversa" para nós —, o botão de resposta é clicável e responde com o título dele citando a mensagem, o mesmo que tocar no celular; antes o atendente achava que só dava pelo telefone, caso do STAY em 10/11/2026), `ListMessage` (cabeçalho, texto e "Ver opções" que expande as linhas), `LocationMessage` (card com link para o Google Maps — sem mapa estático, que exigiria chave) e `ContactMessage` (avatar, nome, telefones e copiar número). Tipo sem `content` (linhas antigas) ou `unknown` cai em `UnknownMessageFallback`: mostra o texto se houver, senão "Mensagem interativa recebida"/"Conteúdo não suportado para visualização" — nunca a palavra `unknown`. Sem `content`, a bolha segue o caminho comum (`MediaBody` + texto).

**Encaminhada**: `m.forwarded` põe no topo da bolha a seta + "_Encaminhada_" (`ForwardedLabel`; score ≥ 5 → "Encaminhada com frequência").

**Encaminhar**: botão de seta no hover da bolha (junto de responder/reagir; não aparece para figurinha nem para mensagem sem `externalId`). Abre `ForwardModal`: busca nas conversas ativas (em atendimento + fila, menos a atual), escolhe até 5 e chama `useForwardMessage`. Os destinos que falharem (ex.: conversa de outro atendente, janela da Meta) voltam num toast e ficam selecionados para tentar de novo. No celular do contato chega como mensagem comum — os providers não aceitam a marca de encaminhada.

**Reações**: o emoji com que o contato (ou o cliente, pelo celular) reagiu aparece num selo pendurado na borda da bolha reagida, atualizado pelo evento `message` do socket. Reação não vira bolha. O atendente reage pelo botão de carinha que aparece no hover ao lado da bolha (junto do responder): seis emojis rápidos; escolher o que já está lá retira. Só para mensagem que chegou ao WhatsApp (tem `externalId`, não está pendente/com falha) e com o número conectado.

**Assinatura** liga/desliga e fica guardada por navegador — é preferência de quem atende, não configuração da empresa. Ligada, a mensagem sai com `*Nome:*` na primeira linha (negrito no WhatsApp), que é como o cliente sabe com quem está falando num número de empresa. No painel a bolha mostra só **Nome:** em negrito, sem os asteriscos (`TextoAssinado`; também reconhece o formato antigo `*Nome*`). A assinatura é aplicada num ponto só (`assinar()` no `ChatPane`), usado pelo campo **e** pela resposta rápida (texto e legenda de mídia) — antes a rápida saía por fora e ia sem nome. Na edição de mensagem, a assinatura fica fora do campo e volta igual ([Editar mensagens](editar-mensagens.md)).

**Menção** insere `@Nome` e serve para a nota interna ("@Ana, esse é seu cliente"). Desde 26/11/2026 ela **avisa**: a nota gera o evento `note_alert` (sala só da pessoa) para quem está com o atendimento (ou foi o último a atender), para cada citado com `@Nome` (primeiro nome ou nome completo, sem acento/maiúscula) e, com `@todos`/`@equipe`, para todo mundo que atende pelo número da conversa. Quem escreveu e quem não atende por aquele número não recebem. O aviso é o mesmo cartão fixo da transferência (âmbar, 🔒 "Nota interna de Ana · na conversa com X", texto e **Abrir conversa**) + som do chat interno + notificação do computador com a janela fora de foco.

## Nova conversa (disparo ativo)

Botão **💬+** ao lado da busca da lista abre `NewConversationModal`: contato (busca nas conversas por nome/telefone, ou digitar um telefone novo + nome opcional), **número de saída** (só conectados; padrão = o do filtro da lista) e a mensagem:

- **API oficial (Meta):** *Template aprovado* (padrão) — seletor com botão de sincronizar (`?refresh=1`), um campo por variável (o `{{1}}` do corpo já vem com `{{contact.first_name}}`), pré-visualização e aviso de cobrança. *Texto livre* fica disponível, mas só é aceito se o contato escreveu nas últimas 24h.
- **Evolution:** texto livre (aceita variáveis).

**Mensagem opcional.** Em branco (ou sem template escolhido), o botão vira **Abrir conversa**: chama o `start` sem `text`/`template`, nada é enviado e a tela abre a conversa — nova nasce assumida por quem abriu; existente abre na aba em que está (encerrada não reabre). A pessoa escreve no chat, onde valem as regras de sempre (janela de 24h, envio frio). Número **desconectado** também aparece no seletor (no fim, marcado): com ele só dá para abrir — os campos de mensagem somem. O modal aceita `contact` já escolhido e `onOpened` (usados pela tela Contatos).

**Número avulso** (fora da agenda e da base): digite o telefone com DDD (`62999999999`, assume 55) ou já com DDI (`5562999999999`, até 15 dígitos) e escolha *Iniciar com …* ou aperte **Enter**. Número curto/longo demais mostra o aviso embaixo do campo. O contato é criado no envio e a tela abre a conversa.

A busca (`GET /conversations/start/contacts`) traz contatos da base e, numa seção **Agenda do celular**, nomes sincronizados do aparelho que ainda não são contato (escolher um preenche telefone + nome e, se possível, o número de onde veio). Para quem não lembra o nome, **Ver agenda do celular** (só em número Evolution) abre a agenda inteira do número selecionado (`GET /numbers/:id/phonebook`), em ordem alfabética, de 50 em 50 carregando sozinha ao rolar (scroll infinito) e virtualizada — só as linhas visíveis vão para o DOM, então agenda de milhares de nomes não trava; o campo de busca passa a filtrar essa lista — e, se o que foi digitado é um telefone, aparece também *Iniciar com …* (e o **Enter**), para número que não está na agenda. A busca é no servidor ([busca textual](07-api.md#busca-textual-de-contatos): sem acento, palavras em qualquer ordem, telefone com máscara), com debounce de 300 ms (`useDebounced`) e spinner dentro do campo enquanto procura. Quem já é contato vem marcado *já é contato* e abre o contato existente.

**Janela de 24h fechada no chat.** Conversa em número da API oficial cujo contato não escreve há 24h troca o composer por uma barra amarela *"Janela de 24h fechada"* com **Enviar template** (`TemplateSendModal`) e o atalho da nota interna. O relógio é o mesmo da lista (`useMinuto`), então a barra aparece sozinha quando a janela vence com a conversa aberta. O seletor (`TemplateFields` + `useTemplateChoice`) é o mesmo do *Nova conversa* e do template de lembrete da Agenda.

Enviou → a lista vai para *Atendendo* e a conversa abre. Uma `idempotencyKey` por abertura do modal evita envio duplo no clique duplo.

## Uma conversa, vários atendimentos

A lista mostra **uma linha por pessoa**, não uma por atendimento. Encerrar e receber mensagem de novo **reabre a mesma conversa** (volta para *Aguardando*) em vez de criar outra — o contato deixa de aparecer duplicado, em "encerrado" e em "aguardando" ao mesmo tempo, com o histórico partido entre as duas.

Os atendimentos continuam separados, mas por dentro: cada encerramento é um registro no **Histórico** (botão no cabeçalho), e é de lá que o relatório de vendas conta. Contar pela conversa somaria uma venda só quando a mesma pessoa compra em março e volta a comprar em junho. **Reabrir** (o contato voltou, ou "Reabrir" à mão) tira da conversa as tags do encerramento anterior — as de Comprou/Não comprou que não são etapa do Kanban (`limparTagsDoEncerramento`) —, senão ela juntava "Achou caro" da manhã com "Indicação" da tarde. Elas continuam no evento `closed` daquele atendimento.

## Histórico do atendimento

Botão **Histórico** no cabeçalho do chat abre a linha do tempo (`GET /conversations/:id/events`): quem assumiu, transferiu, devolveu, encerrou e reabriu, com data. No topo, **atendimentos encerrados** e **reaberturas** — é a pergunta que se faz numa auditoria, e é o que distingue um atendimento reaberto de dois atendimentos.

**Divisórias no chat**: cada evento `closed` vira uma linha "Atendimento encerrado · resultado · quem · data" entre as mensagens (`MarcoDeAtendimento` em `ChatPane`), com "novo atendimento" quando há mensagens depois — é a mesma janela que a auditoria de Relatórios usa (do encerramento anterior até este). Encerramento anterior à primeira mensagem carregada só aparece quando não há página mais antiga.

Ator vazio aparece como **Automação**, nunca em branco: em auditoria, campo vazio é lido como falha de registro.

## Relatórios (gráficos)

`components/reports/ReportChart.tsx` (Recharts 3). Regras:
- Agrupamento por tempo → linha (dias sem dado preenchidos com 0 em `fillTime`); por categoria → barras (horizontais quando há > 4 itens ou rótulos longos); pizza junta o excedente de 6 fatias em "Outros".
- Uma escala só; grade discreta (`--grid`); tooltip por marca; tabela alternativa (ícone de tabela) e CSV.
- Cores categóricas `--c1…--c6` em **ordem fixa**, validadas para daltonismo e contraste nos dois temas (script `validate_palette` do skill dataviz). Nunca gerar cor extra: além de 6, agrupar.
- `XAxis`/`YAxis` precisam ser filhos **diretos** do chart — Fragment quebra a detecção do Recharts.
- Card **Encerrados no período**: quantidade de encerramentos no período (inclui atendimentos iniciados antes dele). Não é mais porcentagem: encerrados ÷ iniciados passava de 100% (ex.: 103%) porque os abertos antes também encerram no período; `kpis.closeRate` saiu da API.
- Métrica `revenue` formata em R$ (tooltip `fmtBRL`, eixo compacto "12 mil"); `win_rate` em %. A seção **Vendas** da visão pronta (KPIs faturado/ticket médio/conversão, faturamento por dia, vendas por atendente com tabela) usa `overview.sales`, que vem da tabela `sales`.
- **Filtros da tela** (topo de `/relatorios`): atalhos Hoje (padrão ao abrir) / Ontem / 7 dias / 30 dias / Este mês / Mês passado, **Data inicial** e **Data final** (inclusiva na tela; a API recebe o dia seguinte, exclusivo), **Tag** e **Consultor**. As datas são do fuso do navegador e vão como o instante do início do dia local — data pura seria meia-noite UTC, e depois das 21h "hoje" virava amanhã. Valem para KPIs, gráficos, Vendas e o detalhamento. O construtor ("Relatório personalizado") tem filtro de consultor próprio.
- **Transmissões** (`app/(app)/transmissoes/page.tsx`, `components/transmissoes/`): item do menu com `campaigns.manage`; sem o recurso `campaigns` no plano, tela de bloqueio com link para Planos. Cartão por transmissão com status, barra de progresso (processados/total) e enviados · entregues · lidos · falhas · ignorados, ao vivo pelo socket `campaign` (rede de segurança: refetch de 30 s enquanto houver ativa); Iniciar / Pausar / Retomar / Cancelar (com confirmação). Pausa automática aparece em âmbar com o motivo, e o socket com `alert` mostra um toast em qualquer tela. **Nova transmissão** (`NewCampaignModal`): nome, número (QR Code ou API oficial), mensagem (QR: texto com variáveis e anexo; Meta: `TemplateFields`), público em blocos que **somam** — *Telefones* (digitados ou colados viram etiquetas formatadas, uma por número; inválido fica riscado e não vai; repetido é ignorado; sem DDI vira 55; número novo vira contato), *Contatos da base* (tags atuais, com **Filtros avançados** recolhidos: tags de encerramento + resultado do último atendimento + período, atendente; ou a caixa *Todos os contatos* no lugar deles) e *Grupos autorizados* (QR) — com contagem ao vivo (`POST /campaigns/preview`, debounce 400 ms) e estimativa de dias pelo teto do número, agendamento; "Salvar rascunho" ou "Iniciar". No QR, iniciar abre o `QrRiskModal` (aviso + checkbox obrigatório). Na API oficial, `CampaignCostBox` mostra o custo previsto na Meta, o gasto do mês × orçamento, o que trava (botão desabilitado) e os avisos; o botão leva o valor ("Iniciar transmissão · R$ 12,50"), e o Iniciar de um rascunho abre a mesma previsão para confirmar. Detalhe: público, mensagem, regras, teto do número nas 24h e quem não recebeu.
- **Auditoria de atendimentos** — colunas **Motivo** e **Etapa** (do Kanban, no encerramento), filtro por motivo e por tag do atendimento; o card "**Não comprou, por motivo**" (antes "por tag") leva à auditoria filtrada pelo motivo. Relatório personalizado tem o agrupamento **Motivo do encerramento**.
- **Auditoria de atendimentos** (`components/reports/Attendances.tsx`, `GET /reports/attendances`): abaixo do detalhamento de vendas, cada encerramento do período. Filtros próprios no topo da seção: **busca por nome ou número do contato**, **atendente** (quem encerrou; encerramento da automação conta para o dono da conversa) e **De/Até** — começam iguais aos do topo da tela e acompanham quando ele muda, mas trocar aqui não mexe no resto do relatório. Abaixo: resultado Todos/Comprou/Não comprou, motivo e tag escolhida **naquele** encerramento. No card **Não comprou, por tag**, cada tag vira um botão com a contagem que filtra a auditoria e rola até ela (motivo em texto de antes das tags filtra por `reason`). Clicar no atendimento abre só a conversa dele — do encerramento anterior até este (`GET /conversations/:id/messages?after&until`), só leitura, com notas internas em amarelo e o nome em **todo** balão: recebida = nome do contato (em grupo, quem escreveu); enviada = atendente do painel, ou, sem atendente, *Pelo celular* / *Pelo WhatsApp Web* / *Por outro aparelho* / *Automático* conforme o `sentFrom` da API (antes tudo sem autor saía "Automático", inclusive o que a portaria respondeu pelo celular, e o balão do contato vinha sem nome), entre as linhas "Início do atendimento" e "Encerrado por … · resultado" — e "Abrir conversa" leva ao chat, onde o atendimento aparece delimitado pelas divisórias de encerramento.
- **Detalhamento de vendas** (`components/reports/SalesDetails.tsx`, hook `useSaleDetails`) fica abaixo da seção Vendas e segue os filtros do topo (período, tag, consultor); aqui só a busca por cliente/número/produto (debounce 350 ms). Resumo do filtro ativo (produtos vendidos, faturamento, ticket médio) vale para todas as páginas; clicar na linha expande os itens.

## Padrões

- Componentes de página são `'use client'` (dependem de estado e socket).
- Texto de UI em português; nomes de código em inglês.
- **Quem é atendido é "contato"**, nunca "cliente": o mesmo sistema atende farmácia, condomínio (morador), clínica (paciente)… "Cliente" na interface fica só para a empresa que assina o Atendo (telas do dono, plano, "fuso do cliente", exportar para outro cliente).
- Cores em `tailwind.config.ts`: `brand` (verde), `surface` (fundos/bordas). Fundo do chat: classe `.chat-bg` em `globals.css`.
- Erros de mutação: `toast.err(err)`; sucesso: `toast.ok('…')` (`components/ui/Toast.tsx`). Confirmações destrutivas usam `ConfirmDialog`, nunca `window.confirm`.
- `useMe()` dá role/nome do usuário logado; telas escondem ações de admin quando `role === 'agent'` (o back também bloqueia — a UI é só conveniência).
- Respostas rápidas comunicam com o composer por um `CustomEvent('atendo:insert-text')` — evita acoplar os dois painéis.
- O `ChatPane` carrega a conversa por id (`useConversation`), não a procura na lista — assim ela não some quando muda de status. Responder uma conversa em *Aguardando* **não troca a aba**: trocar para *Em atendimento* fazia a lista inteira "sumir" (depois de restaurar o histórico tudo volta para a fila, e em *Em atendimento* só estava a recém-respondida). Em vez disso, a conversa aberta que deixa de casar com o filtro fica **fixada no topo** da lista (`ConversationList` → `fixada`, com os dados frescos de `useConversation`) até trocar de conversa ou de filtro — **exceto quando é encerrada**: fora da aba *Encerradas* a conversa encerrada nunca fica fixada (senão seguia em *Em atendimento* até um F5). Ao encerrar, `useSetStatus` já a tira das listas em cache de outro status e atualiza o status de `['conversation', id]` antes do refetch; o socket `conversation` com `status: 'closed'` faz o mesmo nas telas dos outros atendentes (encerramento por fluxo/sistema incluído). O envio atualiza só a linha dela nas listas em cache (`moverConversaParaTopo`: prévia, hora e topo na ordem *recentes*); as outras linhas ficam intactas e o refetch do socket corrige o resto. *Assumir* e *Reabrir* levam para *Em atendimento* e *Devolver* para *Aguardando* — são ações explícitas sobre a conversa aberta, então a aba acompanha e ela continua aberta (`setStatus(status, true)`). *Encerrar* **não troca a aba**: a conversa vai para *Encerradas*, sai da lista atual e é fechada no painel (`setConversation(null)`) — quem encerra quer seguir para o próximo da mesma fila. *Encerradas* é ordenada por `closedAt` (a recém-encerrada no topo; pela última mensagem ela podia ficar fora das 50 primeiras) e a lista de conversas tem `staleTime: 0`, então trocar de aba sempre busca de novo.
- Posse: em *Aguardando* o cabeçalho tem **Assumir**; em *Em atendimento* (dono ou admin) tem **Transferir** (menu com atendentes + *Devolver à fila*). Se outra atendente é dona, o composer vira um aviso. A aba chama-se **Atendendo** para todos os perfis (o atendente comum continua vendo só as dele); admin tem um seletor "Todos / Só as minhas / <atendente>".
- **Nota interna** (permissão `conversations.internal_note`): passagem de bastão, orientação de orçamento, observações — só a equipe vê, nunca vai ao WhatsApp. Fica sempre à vista como **aba** logo acima do campo: *Mensagem para o cliente* (padrão) | *Nota interna* 🔒 (`AbasDoEnvio`). Também liga por **Ctrl+Alt+N** (**⌃⌥N** no Mac; `lib/note-shortcut.ts`, por `e.code`). Era Alt+N até 09/12/2026, mas no Mac Option+N é a tecla do til e atrapalhava escrever "não" ou pelo botão "Nota interna" nas barras em que não dá para responder (encerrada, número desconectado, cota). Ligado, o composer vira âmbar com borda tracejada, a aba fica dourada com *"Visível só para a equipe"* e o botão vira **Adicionar nota** (`POST …/notes`); Esc ou a aba *Mensagem para o cliente* saem. O texto da nota é um estado **separado** do da resposta — desligar o modo nunca transforma a nota em mensagem ao cliente. Sem anexo, áudio, assinatura nem envio direto de resposta rápida no modo nota (ela só entra no campo). Reseta ao trocar de conversa. **Foco**: alternar entre as abas (clique ou o atalho) entrega o teclado ao campo do modo novo, com o cursor no fim do texto — as abas não roubam o foco (`mousedown` sem default). Na mesma linha fica o atalho **Orçamento** ([Orçamentos](orcamentos.md)), que abre o modal e põe o link no campo da mensagem. Colar/escolher mídia: a legenda da prévia (`MediaPreview`) recebe o foco ao abrir, de novo quando o seletor de arquivos do sistema fecha e ao sair do desenho; fechar a prévia (enviou/cancelou) ou anexar documento devolve o foco ao campo da mensagem.
- Cadeado (conversa de outra pessoa): sem `conversations.take_over`, ninguém responde ao cliente por ela; quem tem a permissão de nota vê o cadeado no lugar do composer e abre o modo nota; quem não tem vê só o aviso de quem está atendendo. Com `conversations.take_over` (padrão do Administrador) o composer fica aberto com a faixa "Fulano está atendendo — se você responder, passa para você" e o botão **Assumir agora** (`travado` no `ChatPane`; ver [perfis](18-perfis-de-acesso.md#assumir-atendimento-de-outra-pessoa)).
- Número de envio (API oficial): botão com ícone de celular e o nome do número no cabeçalho (`mostraCanal`/`podeMexerNoCanal` no `ChatPane`). Abre "Enviar por outro número" (só números oficiais conectados, o original marcado), com confirmação (`useSwitchChannel`). Divisor `SeparadorDeNumero` onde o `numberId` muda entre mensagens não internas, só em conversa com `channelChangedAt`. Ver [troca de número](troca-de-numero.md#para-o-atendente).
- Bolha de nota na timeline: centralizada, fundo âmbar, borda tracejada, ícone de nota, cabeçalho *"Nota interna adicionada por <nome>"* + horário e rodapé 🔒 *"Visível apenas para a equipe"*. Nome vem de `author.name` e, se o usuário foi removido, de `authorName` (gravado na nota). Sem nenhum dos dois = *"Aviso automático do sistema"* (fluxo, agenda). Chega em tempo real pelo evento `message` do socket, como qualquer mensagem.
- Número desconectado: o composer é substituído por um aviso com link para *Números* (o back também recusa o envio). Mensagens com `status: failed` mostram o erro e o botão **Tentar novamente** (`POST …/resend`). Todo envio do chat leva uma `idempotencyKey` (UUID por envio). Resposta rápida escolhida sai na hora (ver [Envio](envio.md#respostas-rápidas)).
- Prévia da última mensagem (lista e Kanban): sempre via `formatPreview` (`lib/utils.ts`) — a API grava `[tipo]` quando não há texto e o helper traduz (`[image]` → "📷 Imagem", `[unknown]` → "Mensagem"; vazio → "Sem mensagens"). Prévias novas já saem traduzidas da API (`messagePreview` do shared: texto, ou "📍 Nome do lugar", "👤 Maria", "Mensagem interativa"…); o helper fica para as linhas antigas.
- **Quem respondeu por último** (`LastPreview`, lista e Kanban): quando a última mensagem é nossa (painel, robô, fluxo ou celular), a prévia vem com **✓✓ Você:** na frente, como no WhatsApp — sem isso não dava para saber, olhando a lista, se a conversa está com a gente ou com o contato. Vem de `conversations.lastMessageDirection` (`in`/`out`), gravado junto da prévia; eventos de sistema do grupo não mexem. O envio já marca `out` na lista em cache (`moverConversaParaTopo`). Nulo (conversa encerrada há mais de 30 dias antes do campo existir) só não mostra o selo. **Os ticks seguem o status real** da última mensagem que mandamos (nota interna não conta): ✓ enviada/na fila, ✓✓ cinza entregue, ✓✓ ciano lida, ⚠ falha. A lista (`GET /conversations`) traz `lastMessageStatus` e `lastOutMessageId` (`ConversationQueryService.comUltimaEnviada`: uma consulta `LATERAL` pelo índice `(conversationId, createdAt)`, sem coluna nova); o evento `message` do socket atualiza o tick quando o id bate (`upsertMessageInCache`) e o envio marca a nova como última (`moverConversaParaTopo`). Antes era ✓✓ ciano fixo e tudo parecia lido. No Kanban (sem status) fica ✓✓ cinza.
- Mídia: `MediaBody` renderiza imagem/áudio/vídeo/documento a partir de `mediaUrl` (assinada, expira em 1 h — ao expirar, refetch das mensagens renova). Anexo no composer: `uploadFile()` → prévia → envio com `mediaKey`.
- **Links clicáveis** (`ComLinks` em `MessageBubble.tsx`, 03/12/2026): `http://` e `https://` no texto da mensagem (recebida, enviada, legenda) e da nota interna viram link, que abre em outra aba (`noopener`). Pontuação colada no fim (`.`, `,`, `!`, `)` sobrando) fica fora do link, como no WhatsApp. Só esses dois esquemas: `www.site.com` sem `http` continua texto, e `javascript:` nunca vira link.
- **Velocidade do áudio** (`AudioMessage`): botão `1x` → `1.5x` → `2x` ao lado do tempo, **só no áudio que está tocando** (ou pausado no meio), como no WhatsApp — com o botão em todos os áudios, mudar a velocidade num parecia mudar em todos (03/12/2026). A velocidade é **uma só para todos os áudios** (store `useAudioSpeed` em `lib/audio-speed.ts`, zustand `persist` na chave `vogochat_audio_speed` do `localStorage`): mudar em um áudio aplica na hora aos que estão na tela — inclusive o que está tocando — e aos de outras conversas e aos que chegarem depois. Por navegador, não por usuário.


## Mídia no chat

Acima do campo de texto há atalhos diretos: **Foto**, **Vídeo**, **Arquivo** e **Áudio**.
Cada um abre o seletor já filtrado pelos tipos que a API aceita, para o atendente não
escolher um arquivo que seria recusado depois. O clipe continua ao lado do campo, para
quem prefere escolher qualquer tipo de uma vez.

Antes tudo isso existia apenas atrás do clipe, e na prática ninguém encontrava.

**Áudio gravado no navegador** (`AudioRecorder`): pede o microfone, mostra o tempo enquanto
grava, e ao parar vira anexo — daí em diante é igual a um arquivo escolhido. Botão para
descartar sem enviar, teto de 5 minutos e descarte automático de clique acidental (menos de
1 segundo). O formato é o melhor que o navegador oferecer (ogg/opus, senão webm/opus ou
mp4); a conversão final para o padrão do WhatsApp fica com o provider.

O upload normaliza o tipo: o navegador envia `audio/webm;codecs=opus` ao gravar, e sem tirar
o parâmetro a extensão do arquivo salvo saía errada.

**Tipos aceitos**: qualquer arquivo (txt, exe, zip, csv, .mov, HEIC…). Só HTML, XHTML, SVG e
JavaScript são recusados (`ACTIVE_CONTENT` em `media.controller.ts`, "Tipo não permitido: …"):
servidos pelo domínio da API, rodariam script. Se um desses chegar **recebido** do cliente, o
`GET /media` responde com `Content-Disposition: attachment` (baixa, não abre).

O tipo da mensagem sai de `mediaTypeOf` (`lib/hooks/core.ts`): só JPEG/PNG/WebP/GIF viram
imagem, OGG/MP3/MP4/AAC/WebM/AMR viram áudio e MP4/3GPP viram vídeo — o que o WhatsApp exibe.
O resto (inclusive .mov do iPhone e HEIC) vai como **documento**, com o nome do arquivo.
Antes de 03/11/2026 a API só aceitava imagem, áudio, MP4/3GPP, PDF e Office, e um `.txt` dava
"Tipo não permitido: text/plain".

**Abrir e baixar.** Documento: clicar no nome abre em aba nova; a seta baixa com o **nome
original**. Vídeo ganha a mesma seta ao lado do "tela cheia". Os dois pedem um link novo no
clique (`GET /conversations/:id/messages/:messageId/media`, helpers `openMediaInTab` /
`downloadMedia` em `lib/hooks/core.ts`): o link que vem com a lista vence em ~1 h, e com a
conversa aberta por mais tempo o clique dava "Link expirado ou inválido". O atributo `download`
do `<a>` não servia — o navegador ignora entre domínios (app → api) — por isso o download é
forçado pela API (`?dl=nome` → `Content-Disposition: attachment`). A aba de "abrir" nasce no
próprio clique e só depois recebe o link, senão o navegador bloqueia como pop-up.


## Respostas rápidas com campos para preencher

Modelo com campos (`replyNeedsForm`): painel e atalho `/` disparam `openQuickReplyForm`; o `ChatPane` (`useQuickReplyFill`) troca o composer pela faixa `QuickReplyFillDock` (prévia como bolha tracejada no fim da conversa, `QuickReplyGhost`; a prévia de mídia abre a faixa com o arquivo por "Usar numa resposta"), que monta a mensagem e dispara o `QUICK_REPLY_EVENT` de sempre (`insertOnly` = "Colocar no campo"). Editor dos campos: `components/settings/ReplyFieldsEditor.tsx`. Regras em [Respostas rápidas](respostas-rapidas.md#campos-para-preencher).

## Respostas rápidas com anexo

Cada resposta pode ter **um arquivo** (áudio gravado, foto, vídeo ou documento) além do
texto. Com anexo, o texto vira a **legenda** — e por isso deixa de ser obrigatório.

Ao clicar na resposta no painel, o arquivo e a legenda entram no campo de digitação como um
anexo comum: o atendente ainda revisa e clica em enviar. As variáveis `{{contact.name}}` e
`{{agent.name}}` continuam sendo substituídas.

O anexo é enviado uma vez no cadastro (Configurações → Respostas rápidas) e reaproveitado
em todos os envios — não sobe de novo a cada uso. A chave do storage nunca sai crua: a API
devolve uma URL assinada e temporária, e recusa `mediaKey` de outro cliente.


## Prévia antes de enviar mídia

Escolher um arquivo **não envia nada**. Abre uma tela sobre o chat com o que foi escolhido, a
legenda e, em imagem, as ferramentas de marcação. Antes, o arquivo subia no momento da
escolha e a pessoa só percebia que pegou o errado depois de mandar — e aí já era mensagem
gasta, cobrada e vista pelo contato.

| Tipo | O que a prévia mostra |
|---|---|
| Imagem | a imagem, com rabisco (6 cores, 3 espessuras, desfazer/refazer/apagar) |
| Vídeo | o vídeo com controles |
| Áudio | o áudio com controles — inclusive o que acabou de ser gravado |
| PDF | as páginas, no leitor do próprio navegador (rola para ver todas), e abaixo o cartão do documento. No celular, onde o navegador não mostra PDF embutido, só o cartão |
| Outro documento | cartão como o do WhatsApp: ícone com a extensão, nome, tipo e tamanho |

### Vários arquivos de uma vez

Como no WhatsApp (`MediaPreview` recebe `files[]`). Entram vários pelo clipe (seletor com
`multiple`), arrastando, colando várias imagens ou pelo **+** da própria prévia; soltar mais
arquivos sobre a prévia aberta também junta. Até **30** por leva (`MAX_ARQUIVOS`, o limite do
WhatsApp); o que passar fica de fora, com aviso.

- **Miniaturas** embaixo: clique escolhe qual ver; o X tira da leva (tirar o último fecha a
  prévia); ponto azul = tem legenda. O cabeçalho mostra "2 de 5".
- **Legenda por arquivo**: o campo edita a do arquivo aberto; cada um sai com a sua.
- **Rabisco por imagem**: ao trocar de arquivo, o desenho da imagem aberta é achatado nela (não dá
  mais para desfazer aqueles traços depois de trocar).
- **Enviar** (botão com a contagem, ou Enter) manda **todos, na ordem das miniaturas**, um por vez
  (`onSend` = sobe e envia um). Se um falhar, para ali: a prévia continua com ele e os seguintes,
  legendas preservadas; os já enviados saem da lista.
- **Foto protegida** vale para as fotos da leva que podem ir protegidas; os demais arquivos vão
  normais.

O áudio gravado passa pela mesma prévia: dá para ouvir antes de mandar, em vez de descobrir
depois que ficou ruim.

**O desenho é achatado na imagem no momento de enviar**, na resolução original do arquivo — o
WhatsApp recebe uma imagem só, não imagem mais camada. Os traços são guardados em coordenadas
de 0 a 1, então não escorregam quando a janela muda de tamanho e a espessura acompanha a
escala: traço fino na tela não sai grosso no arquivo. O resultado sai em PNG, porque JPEG
borra marcação fina.

Se o envio falhar, **a prévia continua aberta** com o arquivo e a legenda: o trabalho de
marcar a imagem não se perde num erro de rede.


### Arrastar arquivo

Como no WhatsApp Web: arrastar um arquivo do computador para a conversa mostra a faixa *"Solte
para enviar a Fulano"* sobre as mensagens. Soltar **não envia**: abre a mesma prévia do clipe
(`useFileDrop`, `FileDropOverlay` em `chat/FileDrop.tsx`).

- Vale soltando nas mensagens ou no campo de envio. Soltar fora de uma área que trata o arquivo
  faria o navegador abrir o arquivo na aba e o painel se perderia.
- Só aceita com o campo de mensagem liberado (não aceita com conversa de outra pessoa, número
  desconectado, cota esgotada, encerrada ou janela da Meta fechada). Fora disso o cursor mostra
  que não aceita.
- No modo nota interna, a imagem solta vai para a nota (só imagem, como no colar).
- Vários arquivos de uma vez: vão todos para a prévia (ver [Vários arquivos](#vários-arquivos-de-uma-vez)). Na nota interna, só a primeira imagem.

## Ver imagem e vídeo em tela cheia

Clicar numa imagem do histórico — ou no botão ⤢ no canto de um vídeo — abre o
`MediaViewerModal` (`components/chat/MediaViewer.tsx`) **sobre o chat**, não uma aba nova:
abrir fora tirava o atendente da conversa, que depois voltava e tinha de achar o lugar de
novo. O vídeo continua tocando na própria bolha (o clique nele é do player); ao expandir, o da
bolha pausa e o do visualizador começa sozinho, com os controles nativos completos (play/pausa,
barra, volume, tela cheia do navegador).

Fecha com `Esc`, no X ou clique no fundo — **clicar na mídia não fecha**, senão olhar de perto
(ou dar play) fecharia sem querer. As setas (e `←` / `→`) percorrem as outras imagens e vídeos
da mesma conversa (mensagens apagadas ficam de fora); com o foco no vídeo, `←` / `→` são do
player. **Imagem tem zoom** (`ZoomableImage`): roda do mouse/pinça e duplo clique ampliam na direção
do cursor, botões − / + / tamanho original / girar 90° na barra de baixo, teclas `+` `-` `0`;
ampliada, arrasta com o mouse. Trocar de imagem zera zoom e giro. **Baixar** busca o arquivo e salva com o nome original (o atributo `download` não vale
para a URL do storage, que é de outro domínio); se o storage recusar a busca, abre em aba nova.


## Respostas rápidas: módulo próprio

A gestão de pastas e respostas ocupava **115 das 222 linhas** da página de Configurações.
Virou rota própria (`/respostas`), no menu lateral. Quem entra em Configurações quer aparência,
horário ou segurança — não manter um catálogo que a equipe usa o dia inteiro.

## Configurações em abas

`app/(app)/configuracoes/page.tsx` empilhava tudo numa página só e cada configuração nova a deixava mais comprida. Agora são três abas (barra fixa no topo; a escolhida vai para o endereço, `#conta`, `#empresa`, `#atendimento`, então dá para mandar link direto — o aviso de escopo de número aponta para `#empresa`):

| Aba | Seções | Quem vê |
|---|---|---|
| **Minha conta** | Meu perfil, Aparência, Notificações (som), Segurança | todos |
| **Empresa** | Números, Empresas, Departamentos, Variáveis globais | quem tem alguma das permissões delas |
| **Atendimento** | Horários, Boas-vindas, **Encerramento**, Fluxos padrão | `settings.manage` |

**Assinatura do atendente** (`components/settings/SignatureSection.tsx`, aba Atendimento): "Assinatura obrigatória" (`requireSignature`) — ligada, o `ChatPane` força `assinando` e o botão de assinar do `ComposerBar` não desliga. Aba sem nenhuma seção para a pessoa não aparece (o dono do sistema só vê Minha conta). **Encerramento** (`components/settings/ClosingSection.tsx`): interruptor "Encerramento com venda" (`salesEnabled`) — desligado, o `CloseModal` some com valor/itens/observação/pagamento confirmado, a regra "Exigir valor" some e o `BulkCloseModal` oferece os dois resultados; desligar com os nomes no padrão troca para "Resolvido"/"Não resolvido" (religar desfaz); "Nome dos resultados" (`wonLabel`/`lostLabel`, salva ao sair do campo) — toda tela que mostra o resultado (modal de encerrar, em massa, último encerramento, histórico, filtros da lista, Tags, Relatórios, Transmissões, fluxos padrão) lê o nome por `useOutcomeLabels()`, nunca "Comprou"/"Não comprou" fixo; interruptor "Exigir valor ao encerrar como Comprou" (`requireSaleValue`, padrão ligado). Mais dois, independentes: "Exigir motivo ao encerrar como Comprou" (`requireReasonOnWon`) e "…como Não comprou" (`requireReasonOnLost`); desligado, o `CloseModal` mostra o motivo como "(opcional)". Com orçamento pago no atendimento, o `CloseModal` abre em Comprou, mostra o valor pago e desabilita Não comprou ([Orçamentos › Venda](orcamentos.md#venda)). Desligado, o `CloseModal` deixa encerrar sem valor e avisa que conta como Comprou mas não soma no faturamento (sem valor não há venda em `sales`, então produtos e observação não ficam). Abaixo, **Avisar o cliente ao encerrar** ([Aviso de encerramento](#aviso-de-encerramento)).

Editar exige `quick_replies.manage`; sem a permissão a tela mostra o conteúdo e esconde as
ações (a API checa de novo).

Pastas e respostas se reordenam arrastando pelo `GripVertical` (`@hello-pangea/dnd`, o mesmo
do Kanban). Resposta pode ir para outra pasta aberta; pasta fechada não recebe, porque não dá
para ver onde ela cairia. A árvore nova vai direto para o cache `['quick-replies']` (sem
"pulo" de volta) e só depois para `PATCH .../reorder`; se a API recusar, o cache é recarregado.
O painel do chat e o menu `/` só repetem a ordem que vem da API.

## Preferências de tela

`usePersistedState` (`lib/persisted.ts`) guarda no navegador o que o atendente ajusta e espera
reencontrar: pasta aberta no painel de respostas, aba escolhida (Mensagens/Fluxos), menu
recolhido.

Uma armadilha vale registrar: gravar a cada mudança de valor **apaga o que acabou de ser
lido**. Na montagem, o efeito de escrita roda no mesmo ciclo do de leitura e ainda enxerga o
valor inicial. Por isso o hook só grava depois que o usuário mexeu, marcado no próprio setter
— depender da ordem dos efeitos não resolve.

## Contatos (`/contatos`)

Item **Contatos** no menu, para todos. **Lista** (`GET /conversations/contacts`, `useContactsList`): busca no servidor com debounce, 50 por vez com "Carregar mais"; cada linha mostra nome, telefone, tags, número e situação da conversa mais recente (e com quem está), e o sino cortado de quem se descadastrou. Ações por contato:
- **Abrir conversa** (se já houver conversa no escopo): seleciona a aba e a conversa e vai para `/conversas`;
- **Iniciar conversa / Nova mensagem**: `NewConversationModal` com o contato já escolhido — escolhe o número e, se quiser, a mensagem; sem mensagem só abre;
- **Ficha**: `ContactSheet` (editar exige `contacts.edit`).
**Nova conversa** no topo abre o modal vazio (telefone novo incluído).

**Importar ou exportar planilha** (recolhido, só com `contacts.import_export`). **Exportar** baixa o CSV de `GET /contacts/export`. **Importar** aceita .csv ou .xlsx: o .xlsx é lido no navegador por `lib/xlsx-read.ts` (zip + XML com `DecompressionStream`, sem biblioteca de planilha; só a 1ª aba e os valores) e vai como `rows`. A tela sempre confere antes (`dryRun`): mostra novos, atualizados, sem mudança, inválidos (com a linha), repetidos e tags que não existem; só grava no botão **Importar N contato(s)**. "Sobrescrever o que já está na ficha" refaz a prévia.

## Transferência de atendimento

Configurações → Atendimento → **Transferência de atendimento** (`TransferSection`): liga/desliga o aviso ao cliente e edita os dois textos — para pessoa (`{{atendente}}`, primeiro nome) e para departamento (`{{departamento}}`). Em branco = o padrão. O alerta com som para quem recebe é sempre ligado (ver Tempo real).

## Aviso de encerramento

Configurações → Atendimento → **Encerramento** → **Avisar o cliente ao encerrar** (`CloseMessageFields` em `ClosingSection`): liga/desliga e edita o texto (`{{atendente}}` = primeiro nome de quem atendeu; em branco = o padrão, `DEFAULT_CLOSE_TEXT` em `conversations/close-message.ts`). Ligado, `PATCH /conversations/:id/status` com `closed` chama `ConversationsService.sendCloseNotice` **depois** de encerrar e **antes** da pesquisa de satisfação / fluxo de encerramento:
- sai por `sendAsSystem(..., { allowClosed: true })`: a conversa continua encerrada; quota, janela de 24h da Meta, descadastro e ledger valem como em toda mensagem automática; falha só pula o aviso, nunca o encerramento;
- `idempotencyKey = close-<conversa>-<closedAt>`: um aviso por encerramento;
- não sai no encerramento **interno**, no **em massa** (`closeMany`) nem no da automação (`closeByFlow`);
- o "ok/obrigado" do cliente em resposta cai na carência (`reopen.ts`) e não reabre.

## Foco no campo ao abrir

Abrir uma conversa (lista, mini-chat do Kanban, aviso) foca o campo de mensagem, ou o da nota, se o modo nota estiver ligado. É uma vez por conversa, quando ela carrega. Sem campo (atendimento de outra pessoa, número desconectado), nada acontece. O chat interno da equipe faz o mesmo ao trocar de conversa. Em tela de toque (`pointer: coarse`) não foca, para o teclado não abrir por cima de quem só queria ler.

## Feedbacks (`/feedbacks`) e notas internas

Feedback do gestor sobre atendimentos (Recebidos / Da equipe), botão **Dar feedback** na auditoria, tela de pendências ao entrar (`AttentionGate` no shell) e contador no menu: [feedback-de-atendimento](feedback-de-atendimento.md#front). Leitura das notas internas no balão (`LeituraDaNota` no `ChatPane`): [notas-internas](notas-internas.md#leitura).

## Kanban (`/kanban`)

`app/(app)/kanban/page.tsx` + `components/kanban/`. Uma coluna por tag com `isKanban`, na ordem de `position`, mais a coluna fixa "Sem etapa" (`KANBAN_NO_STAGE`, não é tag). O card fica **só** na coluna da tag principal; as outras tags do atendimento viram pílulas, e as do contato (📌) aparecem só para leitura.

- Arrastar card (`@hello-pangea/dnd`) → `useSetPrimaryTag` → `PATCH /conversations/:id/primary-tag`, otimista no cache `['kanban']` e desfeito se a API recusar. Ordem dentro da coluna não é guardada (manda a última mensagem).
- Clicar numa pílula que é etapa promove a tag e move o card. Pílula de tag que não é etapa fica desabilitada.
- Arrastar colunas só para quem tem `tags.manage` (`PATCH /kanban/columns`); sem a permissão o arraste de colunas nem é montado.
- Duplo clique (ou o botão no card, para o celular) abre `KanbanChatDialog`, que é o próprio `ChatPane` em modo embutido (`<ChatPane conversationId=…/>`): não lê nem mexe na seleção/filtros da tela de conversas. Envio, cota do plano, janela de 24h e posse são os mesmos do chat. Em telas largas (`lg`+) o modal alarga e mostra ao lado o mesmo `QuickRepliesPanel` (Mensagens/Fluxos/dados da conversa), preso à conversa do card por prop (`<QuickRepliesPanel conversationId onClose/>`, contexto `PanelConversation`; sem prop ele segue o store da tela de conversas). Recolher/abrir pelo ícone do cabeçalho do modal, guardado em `kanban-painel` (separado do painel da tela de conversas).
- **Filtros**: busca (na API, com espera de 350 ms), **números** (`NumberFilter`) e **departamento** — os mesmos do store da tela de conversas, inclusive o número padrão da pessoa — e, atrás do ícone de filtros (com contador), status (Todos/Atendendo/Aguardando), atendente (só com `conversations.view_all`: meus, sem atendente, cada pessoa), tags (do atendimento ou do contato), origem (só com vendas) e só não lidas. Esses ficam em `kanban-filtros` (navegador). Tudo vai para `GET /kanban`: o quadro corta nos 500 mais recentes, e filtrar só no front esconderia o que passou do corte.
- **Colunas permanentes (📌)**: tag permanente marcada como coluna aparece com cabeçalho 📌, borda tracejada e selo "contato"; o card nela mostra a pílula 📌 com contorno. Regra de onde o card fica e do arrastar: [Kanban com tags permanentes](06-modelo-de-dados.md#kanban-com-tags-permanentes). `useSetPrimaryTag` repete a regra no cache (`moverNoQuadro`).
- **Encerrar pelo card** (✓ ao lado do abrir, só no hover; no celular sempre à vista): abre o mesmo `CloseModal` do chat (resultado, motivo, tags, venda, fluxo, pesquisa) sem entrar na conversa. Encerrado, o card sai do quadro (invalida `['kanban']`; o socket também avisa). Quem pode encerrar é a regra da API, igual ao chat.
- **Marcar como não lida / lida pelo card** (envelope, junto do ✓ e do abrir): sem não lidas, marca como não lida (`PATCH /conversations/:id/unread`, lembrete do atendente, o contato não fica sabendo); com não lidas, marca como lida. O badge muda na hora no card e na lista de conversas (`useMarkRead`/`useMarkUnread` atualizam `['conversations']` e `['kanban']`).
- Não é feature paga e não tem limite próprio: se a cota de mensagens acabar, o `UsageBanner` global e o composer do mini-chat bloqueiam igual à tela de conversas.

No chat, a tag principal aparece cheia e com estrela no `TagPicker` (não fica mais repetida ao lado do nome no cabeçalho — sobrepunha o nome) (clicar numa tag de coluna já selecionada a torna principal) e no card da `ConversationList`.

As três abas (Atendendo, Aguardando, Encerrado) usam o mesmo card (`ConversationRow`); o que muda por status é só a cor da faixa e o selo de espera (oculto em encerradas). No card, a linha de tags é única, tem altura fixa (`flex-nowrap`, `h-5`, pílulas com `truncate`) e é sempre renderizada, mesmo vazia, para todos os cards terem a mesma altura em qualquer aba. O responsável (`↳ nome`) aparece em qualquer status. Aparecem no máximo **2 tags** (`TAGS_NO_CARD`), nesta ordem: principal, demais do atendimento, depois as do contato (📌). O resto vira uma pílula `+N`; no hover, um tooltip mostra nome e cor das ocultas. Ele é renderizado por portal com `position: fixed` para a rolagem da lista não cortá-lo. O limite vale **só para o card**: o cabeçalho do chat e a ficha do contato continuam mostrando todas as tags.

