# Changelog

Uma entrada por versão publicada (`bash scripts/deploy.sh` gera a partir dos commits desde a
última tag). MAIOR.MENOR.CORREÇÃO — ver docs/17-entrada-em-producao.md#versões.

## 1.35.0 — 2026-12-11

- docs(ia): manual de teste da IA e consumo por tipo em Plano e uso
- feat(ia): arquivos no agente e leitura de fotos do cliente
- feat(ia): "Argumentar" no copiloto e fluxo próprio no botão da IA vendedora
- feat(ia-vendas): desligar a análise na empresa e por contato ("Não é venda")
- feat(ia): botão "Deixar a IA vender" com agente vendedor e técnicas de venda
- feat(ia): transcrição automática dos áudios que a IA lê

## 1.34.1 — 2026-12-10

- fix(build): fontes no repositório em vez de baixar do Google no build
- docs(ia): manual em PDF para configurar a IA que argumenta pelo vendedor
- feat(ia): cache de prompt no agente e custo do cache no ledger
- feat(ia): uso de IA além do incluído só com saldo pré-pago, inclusive na empresa de dono
- feat(planos): transcrição de áudio vira feature própria (ai_transcribe)
- feat(chat): transcrição acende a palavra que está tocando no áudio
- refactor(ia-vendas): análise em JSON e uma migration só
- chore(redis): 4 GB e sem snapshot RDB (o AOF já persiste)
- fix(chat): atalho da nota interna vira Ctrl+Alt+N (⌃⌥N no Mac)
- fix(chat): fragmento em volta do formulário do modelo e do campo de envio
- fix(leitura): abrir a conversa marca como lida no WhatsApp e Evolution aceita chat @lid
- fix(horarios): resposta da faixa de atendimento não cumprimenta no meio da conversa
- fix(respostas): formulário do modelo no próprio chat e "Usar numa resposta" na prévia de imagem
- fix(conversas): ticks da prévia na lista seguem o status real da última enviada
- perf(ia-vendas): prompt da análise enxuto (-42% de tokens) e trava do momento
- feat(ia-vendas): cota de análises no plano, saldo de IA ao passar e modo econômico
- fix(ia-vendas): avalia o vendedor no momento, régua objetiva de quanto fala e mensagem sem cara de robô
- fix(ia-vendas): faixa de uma linha e Perguntar à IA flutuante, sem tomar a conversa
- feat(ia-vendas): análise ao vivo, mensagem pronta, Perguntar à IA em conversa e consumo do mês
- feat(ia-vendas): avaliação do vendedor, etapas da venda e botão Pedir ajuda
- feat(demo): envio e status simulados para as instâncias demo-loja fora de produção
- fix(ia-vendas): cliente simulado pausa a checagem de saúde local enquanto aberto
- fix(ia-vendas): cliente simulado mantém os números da demo conectados
- feat(ia-vendas): cliente simulado para testar como vendedor no banco local
- feat(ia-vendas): avaliação com conversas simuladas e ajustes no prompt
- feat(ia-vendas): classificar o cliente e conferir o "comprou" do encerramento

## 1.34.0 — 2026-12-09

- chore(redis): 4 GB e sem snapshot RDB (o AOF já persiste)
- fix(chat): atalho da nota interna vira Ctrl+Alt+N (⌃⌥N no Mac)
- fix(leitura): abrir a conversa marca como lida no WhatsApp e Evolution aceita chat @lid
- fix(horarios): resposta da faixa de atendimento não cumprimenta no meio da conversa
- fix(chat): fragmento em volta do formulário do modelo e do campo de envio
- fix(respostas): formulário do modelo no próprio chat e "Usar numa resposta" na prévia de imagem
- fix(conversas): ticks da prévia na lista seguem o status real da última enviada

## 1.33.1 — 2026-12-05

- fix(cobranca): pausar avisos de cobrança; Recebi anula o Pix avulso em aberto

## 1.33.0 — 2026-12-04

- feat(boas-vindas): boas-vindas por unidade; devolver as da Mega
- feat(empresas): fluxos e chaves Pix por unidade; separar o que era de cada farmácia
- feat(respostas): pasta de respostas rápidas por unidade
- feat(grupos): mencionar participantes com @ pelo painel, como no WhatsApp
- feat(chat): vários arquivos de uma vez, como no WhatsApp
- docs(ops): registro da junção Extra Popular + Mega Popular aplicada em 03/12/2026
- fix(ops): juntar.sh com keepalive no ssh e --backup para reaproveitar um backup já feito
- fix(ops): junção aceita linha nova da Mega movida junto; conferência cobra só perda e sobra
- fix(ops): conferência da junção Extra/Mega exata por tabela, imune ao movimento ao vivo

## 1.32.0 — 2026-12-03

- feat(empresas): {{empresa}} usa o nome da unidade do número + roteiro da junção Extra/Mega
- feat(conversas): "✓✓ Você:" na prévia quando a última mensagem é nossa (lista e kanban)
- fix(cobranca): religar assinatura do Asaas usa a próxima parcela, não a vencida

## 1.31.0 — 2026-12-03

- fix(chat): ChatPane volta abaixo de 800 linhas (build do web falhava no max-lines)
- feat(chat): links http/https clicáveis nas mensagens e notas
- feat(chat): arrastar a bolha responde, foco volta ao campo depois das ações e velocidade só no áudio tocando
- docs: plano da IA de negociação e briefings dos novos projetos (clinica-crm, sales-coach)
- feat(agente-ia): busca nos documentos acha pelo assunto, modo documento inteiro e resposta em várias mensagens
- feat(chat): arrastar arquivo abre a prévia e PDF aparece na prévia

## 1.30.1 — 2026-12-02

- fix(fluxos): desativar encerra as conversas que estão dentro do fluxo
- fix(contatos): agenda de número reservado não nomeia contato da conta
- feat(chat): abrir nas não lidas, botão de ir ao fim e botão "@" de menção

## 1.30.0 — 2026-12-02

- docs(produção): subida em dois deploys para o rollback desfazer só a refatoração
- chore(produção): rollback rápido sem build e operações do Vida Urbana
- chore(refatoração): scripts de validação no repositório (verify, di-check, smoke HTTP)
- docs(arquitetura): fumaça HTTP develop × refatoração (177 rotas GET, status idênticos)
- docs(arquitetura): roteiro de validação da refatoração
- chore(segurança): auditoria de isolamento por rota (scripts/audit-tenant-routes.cjs)
- refactor(modo): regra do modo da conversa com fonte única no shared
- feat(números): modo de atendimento por número (sem relatório / livre / livre com relatório)
- chore(qualidade): Vitest no web e max-lines como erro
- refactor(chat): cabeçalho e diálogos do ChatPane em componentes próprios
- refactor(chat): estado da nota interna, tickets, pulo até a mensagem e anexo saem do ChatPane em hooks
- refactor(camadas): nenhum controller acessa o banco; lint impede voltar
- refactor(conversas): regras de enviar, iniciar, encerrar, digitando e lida saem do controller
- refactor(conversas): DTOs do controller de conversas em conversations.dto.ts
- refactor(companies): AdminCompaniesController fino; regras em CompaniesSystemAdminService
- refactor(companies): CompaniesController fino; regras em CompaniesAdminService
- refactor(scheduling): SchedulingController fino; regras em SchedulingAdminService
- refactor(whatsapp): NumbersController fino; regras em NumbersAdminService
- refactor(ia): controllers de créditos, agentes e chave própria em arquivos .controller.ts
- refactor(ciclos): WhatsAppCoreModule e fim dos ciclos e forwardRefs da API
- refactor(histórico): HistorySyncService vai para o módulo de conversas
- refactor(ciclos): conversas deixa de importar o módulo de fluxos
- refactor(camadas): answer.ts (interpolação de variáveis) sai de flows para common/interpolation
- feat(templates): template no bloco Conteúdo dos fluxos e em mensagens agendadas; resposta rápida no agendamento
- feat(conversas): troca do número de envio também para QR Code
- docs(arquitetura): andamento das fases 0–3, pendências e validação de cada fatia
- refactor(ia): validação das etapas do agente em agent-stages.ts (ciclo ai-agents ↔ portable-db sai)
- refactor(dto): DTOs de números e agenda saem dos controllers
- refactor(work-schedules): UsersScheduleController fino; regras em WorkSchedulesService
- refactor(work-schedules): WorkSchedulesController fino; regras em WorkSchedulesService
- refactor(audit): AuditController fino; regras em AuditService
- refactor(auth): AccessLogController fino; regras em AccessLogService
- refactor(close-reasons): CloseReasonsController fino; regras em CloseReasonsService
- refactor(pix-keys): PixKeysController fino; regras em PixKeysService
- refactor(tags): TagsController fino; regras em TagsService (KINDS no dto, sem ciclo)
- refactor(whatsapp): GroupsController fino; regras em GroupsService
- refactor(billing): BillingController fino; regras em BillingService
- refactor(flows): FlowsController fino; regras em FlowsService
- refactor(work-schedules): AccessRequestsController fino; regras em AccessRequestsService
- refactor(work-schedules): PublicAccessRequestsController fino; regras em PublicAccessRequestsService
- refactor(work-schedules): ScheduleCalendarController fino; regras em ScheduleCalendarService
- refactor(tenants): SystemOwnersController fino; regras em SystemOwnersService
- refactor(tenants): TenantTemplatesController fino; regras em TenantTemplatesService
- refactor(tenants): ProfilesController fino; regras em ProfilesService
- refactor(internal-chat): StaffChatController fino; regras em StaffChatService
- refactor(dto): DTOs saem de dentro dos controllers para arquivos .dto.ts
- refactor(flows): FlowStopController fino; regras em FlowStopService
- refactor(ignored-contacts): IgnoredContactsController fino; regras em IgnoredContactsService
- refactor(global-variables): GlobalVariablesController fino; regras em GlobalVariablesService
- refactor(work-schedules): ShiftController fino; regras em ShiftService
- refactor(satisfaction): SatisfactionReportController fino; regras em SatisfactionReportService
- refactor(satisfaction): SatisfactionSurveysController fino; regras em SatisfactionSurveysService
- refactor(notices): NoticesController fino; regras em NoticesService
- refactor(internal-chat): SupportController fino; regras em SupportService
- refactor(internal-chat): InternalChatController fino; regras em InternalChatService
- refactor(quick-replies): QuickRepliesController fino; regras em QuickRepliesService
- refactor(tenants): TenantsController fino; regras em TenantsService
- refactor(departments): DepartmentsController fino; regras em DepartmentsService
- refactor(monitor): MonitorController fino; regras em MonitorService
- refactor(contact-attributes): ContactAttributesController fino; regras em ContactAttributesService
- refactor(metas): GoalsController fino; regras em GoalsService
- refactor(monitor): monitor.module.ts separado em dto, service, controller e module
- refactor(notices): notices.module.ts separado em dto, service, controller e module
- refactor(audit): audit.module.ts separado em dto, service, controller e module
- refactor(contact-attributes): contact-attributes.module.ts separado em dto, service, controller e module
- refactor(global-variables): global-variables.module.ts separado em dto, service, controller e module
- refactor(pix-keys): pix-keys.module.ts separado em dto, service, controller e module
- refactor(goals): goals.module.ts separado em dto, service, controller e module
- refactor(tenants): tenant-lifecycle.module.ts separado em dto, service, controller e module
- refactor(close-reasons): close-reasons.module.ts separado em dto, service, controller e module
- refactor(departments): departments.module.ts separado em dto, service, controller e module
- refactor(ignored-contacts): ignored-contacts.module.ts separado em dto, service, controller e module
- refactor(web): chat interno, clientes e editor de modelos divididos em componentes
- refactor(fechamento): página do fechamento financeiro dividida por seção
- fix(ciclos): checagem do web enxerga os aliases e o último ciclo do web sai
- refactor(chat): subcomponentes do ChatPane em arquivos próprios; ciclos checados também no web
- refactor(secure-media, kanban): separação do secure-media e ciclo dto↔service do kanban desfeito
- revert: separação automática do secure-media.module saiu errada
- refactor(kanban): kanban.module.ts separado em dto, service, controller e module
- refactor(finance-reports): client-costs.module.ts separado em dto, service, controller e module
- refactor(secure-media): secure-media.module.ts separado em dto, service, controller e module
- refactor(auto-reassign): auto-reassign.module.ts separado em dto, service, controller e module
- refactor(contacts): contacts.module.ts separado em dto, service, controller e module
- refactor(quick-replies): quick-replies.module.ts separado em dto, service, controller e module
- refactor(tags): tags.module.ts separado em dto, service, controller e module
- refactor(payments): payments.module.ts separado em dto, service, controller e module
- refactor(billing): meta-costs.module.ts separado em dto, service, controller e module
- refactor(companies): companies.module.ts separado em dto, service, controller e module
- refactor(attendance-queue): attendance-queue.module.ts separado em dto, service, controller e module
- refactor(satisfaction): satisfaction.module.ts separado em dto, service, controller e module
- refactor(reviews): reviews.module.ts separado em dto, service, controller e module
- refactor(work-schedules): work-schedules.module.ts separado em dto, service, controller e module
- refactor(internal-chat): internal-chat.module.ts separado em dto, service, controller e module
- refactor(tenants): tenants.module.ts separado em dto, service, controller e module
- refactor(orçamentos): budgets.module separado em dto, service, controller e module
- refactor(relatórios): controller fino, ReportsService e relatório diário em arquivos próprios
- refactor(fluxos): mensagens automáticas e jobs saem do motor
- refactor(fluxos): saída e passos-folha saem do FlowEngineService
- refactor(entrada): InboundService dividido por caminho do dado
- docs(claude): como o Claude sobe a API local com segurança (banco descartável, sem Evolution)
- docs(arquitetura): andamento da Fase 2 e mapa do módulo de conversas
- refactor(conversas): atribuição e nova conversa saem do ConversationsService
- refactor(conversas): ciclo de vida do atendimento sai para ConversationLifecycleService
- refactor(conversas): consultas saem para ConversationQueryService
- refactor(conversas): tags da conversa saem para ConversationTagsService
- refactor(conversas): notas internas saem para ConversationNotesService
- refactor(conversas): ações sobre mensagens saem para MessageActionsService
- refactor(conversas): apresentação de mensagens sai do ConversationsService (MessagePresenter)
- chore(qualidade): fase 0 do plano de arquitetura — lint, ciclos e testes confiáveis
- docs: plano de arquitetura (fases 0–5) da auditoria de 01/12
- perf(banco): raw sem miniatura base64, índice sem uso removido e tsbuildinfo fora do git
- feat(respostas rápidas): templates da Meta no painel quando o número é oficial
- feat(grupos): aviso de quem entrou/saiu/adicionou no grupo e fim das bolhas técnicas
- docs: plano da auditoria automática de atendimentos (sinais + IA com calibração)

## 1.29.0 — 2026-12-02

- docs(produção): subida em dois deploys para o rollback desfazer só a refatoração
- chore(produção): rollback rápido sem build e operações do Vida Urbana
- feat(números): editar nome e telefone do número
- fix(conversa): selo flutuante do dia com o texto dentro do balão
- fix(fluxos): contato isento responde ao fluxo que o atendente iniciou
- feat(respostas rápidas): modelos com campos para preencher na hora do envio
- feat(encerramento): observação livre no resultado negativo (lost)
- feat(encerramento): "Atendimento interno" passa a se chamar "Não gerar relatório" na tela

## 1.28.1 — 2026-12-01

- feat(transmissões): filtro por motivo do último atendimento; consulta do último encerramento sem subconsulta por contato

## 1.28.0 — 2026-12-01

- feat(números): modo de atendimento por número (sem relatório / livre / livre com relatório)
- docs(claude): como o Claude sobe a API local com segurança (banco descartável, sem Evolution)
- feat(templates): template no bloco Conteúdo dos fluxos e em mensagens agendadas; resposta rápida no agendamento
- test: testes isolados do .env local e 4 testes desatualizados corrigidos
- feat(conversas): troca do número de envio também para QR Code
- perf(banco): raw sem miniatura base64, índice sem uso removido e tsbuildinfo fora do git
- feat(respostas rápidas): templates da Meta no painel quando o número é oficial
- feat(grupos): aviso de quem entrou/saiu/adicionou no grupo e fim das bolhas técnicas
- docs: plano da auditoria automática de atendimentos (sinais + IA com calibração)

## 1.27.0 — 2026-11-27

- feat(mídia): servir do R2 por redirecionamento e migrar o disco sem buraco
- fix(cobrança): faixa da mensalidade diz "venceu em" depois do vencimento, não "vence hoje"
- feat(ligações): silenciar o aviso de ligação por número, para cada pessoa
- feat: assumir atendimento de outra pessoa; trocar o número de envio na mesma conversa (API oficial)

## 1.26.1 — 2026-11-26

- feat(feedback): dar feedback direto da linha "Atendimento encerrado" na conversa

## 1.26.0 — 2026-11-26

- feat: feedback de atendimento; notas internas com leitura, @menção e imagem; filtros no Kanban
- feat: avisos da equipe que chamam atenção; nomes no relatório; selo de data ao rolar
- feat(conversas): busca em todas as abas; encerrada não trava a resposta
- fix(evolution): reinicia a instância após 3 timeouts seguidos de envio

## 1.25.0 — 2026-11-25

- feat(kanban): marcar como não lida / lida pelo card
- fix(equipe): comentário JSX fora do map (quebrava o typecheck)
- feat(evolution): chave Pix em texto logo depois do cartão
- feat(equipe): tabela em largura total com ações fixas à direita

## 1.24.0 — 2026-11-25

- feat(kanban): tags permanentes como colunas (📌, do contato)
- feat(kanban): encerrar atendimento pelo card

## 1.23.0 — 2026-11-25

- feat(tags): tags de transição × permanentes
- feat(escalas): tornar acesso temporário permanente
- feat(meta): mensagem indisponível (131060) com aviso claro no chat

## 1.22.3 — 2026-11-24

- feat(meta): áudio ogg/opus sai como mensagem de voz (voice: true)
- fix(meta): ogg convertido começa em tempo positivo (131053)

## 1.22.2 — 2026-11-24

- (sem commits novos)

## 1.22.1 — 2026-11-24

- fix(meta): áudio ogg sobe como audio/ogg; codecs=opus

## 1.22.0 — 2026-11-23

- fix(meta): converter áudio webm para ogg/opus antes de enviar pela API oficial
- feat(cobranca): corrigir assinatura em dobro no Asaas
- feat(cobranca): migração reaproveita a assinatura antiga do Asaas
- feat(chat): transcrever áudio sob demanda
- feat(fluxos): encerrar sem resultado e fora dos relatórios
- feat(meta): terminar verificação e registro do número oficial sem remover; R2 no roadmap
- feat(clientes): tabela em largura total, ações fixas e alteração em massa; limite de log nos containers
- fix(numeros): reabrir Adicionar número volta para Conectar com a Meta
- feat(meta): portfólio do cliente no número oficial (business_management) e roteiro da análise do app
- feat(figurinhas): mostrar como no WhatsApp, seletor de recentes e encaminhar
- fix(envio): figurinha (.webp) sai como figurinha, não como foto

## 1.21.0 — 2026-11-18

- test(segmentos): vocabulário e rótulos do ranking no shared, com testes
- feat(segmentos): vocabulário e ranking para quem não vende; tickets de administradora e jurídico
- fix(conversas): respondidas pelo celular voltam para a fila
- fix(entrada): resposta sem o nono dígito cai no contato chamado com o 9

## 1.20.4 — 2026-11-17

- fix(conversas): nome do contato no topo da conversa não some espremido pelas ações
- feat(escalas): renovar acesso temporário expirado

## 1.20.3 — 2026-11-17

- feat(equipe): editar pessoa escolhe o perfil de acesso, como na criação
- fix(relatorios): venda de contato isento não conta (conversão do ranking passava de 100%)
- fix(cobranca): com Pix avulso em aberto, a assinatura do Asaas começa no ciclo seguinte
- feat(cobranca): assinatura por boleto no Asaas, lembretes pelo Asaas e data limite para cancelar

## 1.20.2 — 2026-11-16

- fix(conversas): respondida pelo celular também não volta sozinha para o atendente
- fix(conversas): reaberta pelo contato vai para a fila e desativar libera os atendimentos

## 1.20.1 — 2026-11-16

- fix(web): entrar em outro cliente volta a abrir o cliente escolhido
- feat(cobranca): lembretes de mensalidade também para clientes sem gateway
- fix(conversas): fluxo de encerramento não duplica o atendimento nos relatórios

## 1.20.0 — 2026-11-16

- fix(cobranca): mensalidade avulsa vencida suspende o cliente sem gateway
- fix(whatsapp): resposta citando mensagem apagada pelo contato sai sem a citação
- fix(web): motivos, tags e departamentos em cor muito escura legíveis no modo noturno
- fix(numeros): avisos de conexão em tom neutro, sem alarde
- fix(numeros): aviso de número desconectado sem alarde na primeira queda
- feat(conversas): grupos e conversas livres numa seção própria em Atendendo
- feat(conversas): respondidas pelo celular saem da contagem e vão para o fim de Aguardando
- fix(ia): Gemini travado troca de modelo e o agente tenta de novo em vez de desistir
- fix(ia): documentos no Ollama gravam os vetores a cada 8 trechos
- fix(web): trocar de empresa recarrega a página e nunca grava no cliente anterior

## 1.19.0 — 2026-11-11

- chore(infra): liga o Ollama (bge-m3) em produção para os documentos do agente
- chore(infra): teto de memória da aplicação e pg_stat_statements no Postgres
- perf(db): índices de conversas por atendente e por contato; revisão de escalabilidade
- fix(ia): agente responde valores e todas as partes da pergunta; JSON tolerante e busca sem palavras de conversa
- feat(ia): Gemini 3.5 na chave própria e Ollama de dev para embeddings
- feat(ia): embeddings locais com Ollama (bge-m3) prontos para ligar
- feat(escalas): ajustes no calendário de escalas
- feat: hierarquia de departamentos, acesso padrão do perfil, Gemini com saldo de IA e melhorias de atendimento

## 1.18.0 — 2026-11-11

- (sem commits novos)

## 1.17.0 — 2026-11-08

- feat: fila de atendimento, tipos de ticket, documentos do agente de IA e isento sem trava de dono

## 1.16.0 — 2026-11-06

- feat: chave própria de IA, redistribuição automática, ticket da conversa, custo por cliente e VogoPartner com login existente
- fix(backup): conferir dumps e envio ao R2, alerta e conferência de mídia que termina
- feat(ia): agente de IA com etapas e ferramentas do sistema
- feat(escalas): calendário mensal e semanal com folga, turno extra e troca

## 1.15.0 — 2026-11-04

- feat: VogoPartners e ajustes em andamento
- fix(numeros): trocar para a Meta com número de outro card dá 409, não 500
- fix(meta-signup): fechar a janela da Meta encerra o cadastro
- fix(numeros): cadastro recusado pela Meta não fica como duplicata
- fix(shared): rótulo do tipo de mensagem call
- feat(ligacoes): ligação registrada na linha do tempo da conversa
- fix(ligacoes): "Contato novo" no lugar de "Número oculto"
- fix(ligacoes): telefone de quem liga a partir do @lid
- fix(ligacoes): tipo literal de fase no aviso de ligação
- feat(ligacoes): aviso de ligação no WhatsApp + abrir/baixar arquivo com link novo
- fix(anexos): aceita qualquer arquivo (txt, exe, mov…) exceto HTML/SVG/JS

## 1.14.4 — 2026-10-31

- feat(envio): trava de contatos novos por dia pode ser desligada por número

## 1.14.3 — 2026-10-30

- feat(orcamentos): desconto em R$ ou %, e campos do orçamento alinhados

## 1.14.2 — 2026-10-30

- fix(agendadas): modal de agendar sem <form> e fora do formulário da conversa
- feat(orcamentos): desconto visível e orçamento por mensagem opcional (padrão: só link)
- fix(agendadas): Agendar não envia mais a mensagem na hora
- feat(meta): coexistência com o aplicativo WhatsApp Business do celular
- feat(meta): cadastro incorporado (Conectar com a Meta) sem token nem IDs
- feat(numeros): atualizar o token de um número Meta (botão Credenciais)

## 1.14.1 — 2026-10-30

- feat(site): página /exclusao-de-dados (a Meta não aceita URL com #)

## 1.14.0 — 2026-10-30

- feat(infra): publicar o site público (vogochatplus.com.br) com a política de privacidade

## 1.13.0 — 2026-10-30

- fix(web): erros de lint que quebravam o build (hook condicional em Clientes, aspas em Horários)

## 1.12.0 — 2026-10-30

- feat(agendadas): agendar mensagem para número novo pela Nova conversa
- feat(meta): gasto com a API oficial e custo previsto na transmissão
- feat: tickets internos, desativação real de cliente e ajustes de financeiro/orçamento

## 1.11.0 — 2026-10-29

- feat(conversas): filtro de ticket com Todos, Gera ticket e Não gera ticket
- feat(financeiro): fechamento do mês com contas a pagar, impostos e parte dos sócios
- fix(web): máscara em CPF/CNPJ, telefone, CEP e cartão nos formulários
- feat(cobranca): cobrança de ativação (instalação + 1ª mensalidade) por Pix
- feat(orcamentos): orçamento numerado com aprovação antes do link de pagamento
- feat(envio): contatos novos por dia ajustável por número (QR), pelo dono do sistema

## 1.10.2 — 2026-10-29

- feat(cobranca): "Migrar só este" na prévia da cobrança por Pix (um cliente por vez)
- docs(retomada): webhook do Asaas configurado e testado
- docs(retomada): v1.10.1 no ar com a cobrança por Pix escondida dos clientes

## 1.10.1 — 2026-10-29

- feat(cobranca): botão do dono para liberar/esconder dos clientes a cobrança por Pix (Asaas)
- docs(retomada): chave do Asaas comentada até o webhook; como reativar no passo 4
- docs(retomada): v1.10.0 no ar; próximo passo é o webhook do Asaas
- docs: roteiro para retomar o deploy v1.10.0 e a mensalidade por Pix (Asaas)

## 1.10.0 — 2026-10-29

- chore(site): tsconfig.tsbuildinfo regenerado no build
- feat(cobranca): mensalidade por Pix no Asaas — migração automática da cobrança manual, lembretes por e-mail (Brevo) com QR e copia e cola, aviso no painel
- fix(relatorios): aspas tipográficas no aviso da auditoria (lint react/no-unescaped-entities quebrava o next build)
- feat(condominios): separação por empresa opcional (equipe, contatos, transmissões); contatos com lista e ações; abrir conversa sem mensagem; atraso da 1ª mensagem no fluxo; relatórios sem venda; política de privacidade
- feat(equipe): registro de acessos (quem esteve logado por dia e calendário por pessoa); tabela da Equipe responsiva; perfis de acesso em cartões e editor por área
- fix(envio): ordem estrita na conversa; atendente libera a automática segurada à frente; textos seguidos juntos no aquecimento; despedida atrasada de conversa encerrada é descartada
- feat(escalas): tolerância para sair configurável por escala, com contador na tela até travar
- feat(ops): leitura de produção só com papel atendo_ro e escrita manual só pelo write.sh (simulação, contagem esperada, registro)
- feat(conversas): conversas livres aparecem em Atendendo com o selo Livre (fora dos contadores e relatórios)
- feat(envio): varredura a cada minuto de mensagem pendente sem job na fila (volta para a fila ou vira não enviada)
- fix(infra): deploy recria o caddy quando o Caddyfile muda; Redis com maxmemory 2gb

## 1.9.1 — 2026-10-26

- fix(seguranca): next 15.5.28, zod 4 e overrides das dependências vulneráveis; headers de segurança no painel
- docs(seguranca): checklist de 20 itens com situação em produção e prioridades

## 1.9.0 — 2026-10-26

- fix(equipe): adicionar várias valida o campo ao sair dele ou ao convidar, não enquanto digita
- fix(equipe): adicionar várias responsivo — seletor de perfil não corta mais o texto, vira bloco no celular
- feat(equipe): adicionar várias com perfil por pessoa (tabela linha a linha + colar de planilha)
- fix(menu): menu lateral rola em tela baixa, com marca e rodapé fixos
- feat(equipe): adicionar várias pessoas de uma vez (lista colada, mesmo perfil, por convite)

## 1.8.1 — 2026-10-26

- fix(envio): automática segurada pelo teto/h não empurra mais o envio do atendente
- feat(relatorios): relatório diário por e-mail com ranking da equipe (feature daily_report, opt-in por usuário)
- feat(dono): Clientes com mensalidade e exportar CSV; Financeiro só de leitura, sem a aba Assinaturas duplicada, nomes levam ao cliente
- fix(backup): mídia incremental pelas últimas 48 h e conferência completa semanal
- feat(financeiro): aba Em teste com receita a converter e exportar CSV em todas as abas; doc da migração para a Meta oficial

## 1.8.0 — 2026-10-25

- feat(atendimento): resposta pelo celular sem limbo, aviso de encerramento, atalho de isentos e atendimentos internos em Relatórios

## 1.7.2 — 2026-10-25

- fix(backup): mídia incremental no R2 e só a cópia de hoje no servidor
- feat(multiempresa): uma pessoa em várias empresas + seletor com busca (Ctrl+K)
- feat(donos): empresa de dono do sistema tem acesso amplo, independente do plano

## 1.7.1 — 2026-10-23

- test(send-queue): ConversationsService recebe PermissionsService
- fix(evolution): ack da stanza <status> e canário para testar imagem nova
- fix(conversations): transferir só para quem atende pelo número da conversa
- wip(donos): donos do sistema — migration system_owner, controller, tela /donos e OwnerSwitcher

## 1.7.0 — 2026-10-22

- fix(whatsapp): tipos da recuperação (logger da base, Set<string>, teste com a fila nova)
- fix(deploy): snapshot da Evolution quando a imagem em execução sumiu
- chore(evolution): imagem v2.3.7-atendo.5 (atendo.4 + sonda de recebimento)
- feat(whatsapp): recupera mensagens que o número não recebeu ao vivo
- feat(evolution): sonda de recebimento no Baileys (recv-probe)
- fix(conversations): citada traz senderName (nome de quem escreveu no grupo)
- feat: mensagens entre números da conta e grupos nas conversas
- feat: distribuidor "só quem está online", menu por permissão/plano e hub de Escalas e plantões
- docs(backup): produção guarda só a cópia local mais recente
- perf(auth): limpeza diária de refresh_tokens e Monitor sem varrer a tabela
- feat(mail): envio de e-mail transacional pelo Brevo

## 1.6.1 — 2026-10-20

- fix(chat): canal Suporte some do chat interno do cliente — fica só a comunicação da equipe
- fix(web): abas da lista de conversas sem aperto, Conversas livres nos filtros e contato isento com um clique
- docs(evolution): resultado do teste com WhatsApp real da v2.3.7-atendo.4
- fix(whatsapp): crase no comentário SQL fechava o template do Prisma.sql em receive-stall
- docs(evolution): registra o hotfix do cache IsOnWhatsapp aplicado em 19/10 22:23
- fix(evolution): imagem atendo.4 — credencial não sobrescrita, recebimento que não trava, cache IsOnWhatsapp desligado
- fix(whatsapp): nota interna não conta como sinal de vida na detecção de 'parou de receber'
- fix(web): tira os avisos de proteção contra bloqueio da tela do cliente
- feat(chat): chat da equipe do suporte entre super_admins
- fix(deploy): chaves nas variáveis antes de '…' — o bash 3.2 do macOS lia o caractere como parte do nome

## 1.6.0 — 2026-10-19

- feat(perfis): perfis padrão identificados por systemRole, renomeáveis e excluíveis
- fix(backup): retenção remota separada da local e rclone compatível com token R2 restrito ao bucket
- test: testes locais da estabilização — carga sintética, laboratório de reconexão e roteiro com WhatsApp real
- fix(evolution): guarda de conexão na 2.3.7 — uma conexão por instância, gerações de socket e backoff com jitter
- fix(whatsapp): prazos nas chamadas à Evolution, restart manual com trava, 402/403/406 como queda e ordem do connection.update
- fix(deploy): deploy comum não reconstrói nem reinicia a Evolution; deploy próprio com rollback
- fix(evolution): backport da CVE-2026-48063 no Baileys rc.9 e trava dos gatilhos de placeholder
- docs: estratégia de atualização da Evolution/Baileys e CVE-2026-48063 (proposta)
- docs(auditoria): base segue no QR; Cloud API só por cliente
- docs: auditoria da Evolution API (banimentos, desconexões, webhooks) e plano de migração
- feat(escalas): modo fim de turno com passagem travada e corte imediato de sessão
- feat(escalas): popup no login fora da escala com pedido de autorização ao gestor
- perf(tempo-real): espalha a recarga da reconexão e para de tentar com sessão encerrada
- feat: fila de suporte com tickets, aviso de sincronização ao reconectar número e tempo real que se recupera sozinho
- feat(escalas): escalas de trabalho, trava de login por turno e acessos temporários
- feat(chat-interno): clicar na barra minimizada reabre o chat
- feat: previews ricos no editor de fluxos, fluxos de encerramento e suporte entrando como cliente
- fix(web): aspas no JSX quebravam o build (react/no-unescaped-entities)

## 1.5.0 — 2026-10-17

- commit para validar
- feat(chat-interno): canal de suporte entre o cliente e o dono do sistema
- feat(ui): botão do chat da equipe redesenhado e menu "Mensagens agendadas"
- feat(chat-interno): responder mensagem, gerenciar membros e apagar grupo
- fix(chat-interno): trava magnética nas laterais e janela sempre encaixada na tela
- feat: contatos isentos de ticket e chat interno da equipe
- feat: import/export de contatos, transferência com aviso e alarme, teste de som
- wip: grupos restritos, ajustes da agenda, e-mail da equipe e ordenação (em andamento)
- feat(modelos): configurações de atendimento no modelo de perfil
- feat(conversas): excluir a conversa inteira, preservando o ledger de cobrança
- feat(agendadas): tela com todas as mensagens agendadas, filtros e cancelamento
- feat(admin): filtrar clientes por presença e conexão dos números
- feat(fluxos): ordenar a lista de fluxos arrastando
- feat(fluxos): menu do fluxo como botões clicáveis no QR (Evolution)
- feat(atendimento): encerramento sem venda e assinatura obrigatória
- feat(meta): templates com mídia e botões dinâmicos, inscrição na WABA e erros em português
- perf: painel recarrega menos, mídia com cache, backup de madrugada e teto de CPU no evolution-db

## 1.4.1 — 2026-10-16

- fix(envio): mensagem do atendente não espera atrás de automática segurada pela proteção

## 1.4.0 — 2026-10-16

- feat(chat): / no campo abre as respostas rápidas
- feat(fluxos): card Tratar dados com prévia em valores de exemplo
- fix(agenda): sincronização diária às 03:00, um aviso por conversa e nomes normalizados
- fix(whatsapp): teto de buscas de histórico, health check destrava pending_qr e evolution-db com mais memória
- feat(fluxos): transformar texto números JSON e datas no Manipulador
- feat(fluxos): salvar mapeamentos HTTP na ficha do contato
- fix(fluxos): adaptar painéis à largura lateral

## 1.3.1 — 2026-10-15

- fix(foto protegida): frase sem {{link}} ganha o link no final ao salvar, em vez de bloquear
- feat(pesquisas): seletor de variáveis nos textos da pesquisa (cliente, empresa, ficha, globais e quem atendeu) com prévia em valores de exemplo
- feat(páginas públicas): frase da foto protegida configurável ({{link}}, {{validade}}, {{primeiro_nome}}) e logo da empresa na foto protegida e no orçamento, com a marca do painel como padrão
- feat(fluxos): bloco Encerrar conversa pode enviar a pesquisa de satisfação (padrão ou escolhida), com aviso à equipe quando não sai

## 1.3.0 — 2026-10-15

- fix(chat): opção de foto protegida na tela de prévia do anexo (onde o arquivo escolhido é enviado)
- feat(site): landing da VogoChat em apps/site; índice de docs e variáveis de ambiente (site e orçamento de IA)
- fix(relatórios): campo Tag com a mesma altura e borda dos outros filtros
- feat: intervalo Moderado passa a 3–6s; agrupar por atendente vem marcado por padrão
- feat(relatórios): filtro de empresa na própria página (independe do menu) e empresa removida continua nos relatórios com o histórico dos números excluídos
- fix(relatórios): empresa selecionada inclui o histórico dos números excluídos dela — a soma das empresas volta a bater com Todas
- fix(chat): mídia antiga do histórico importado mostra que o WhatsApp não guarda mais o arquivo, em vez de 'indisponível'
- fix(chat): rota de mensagens assíncrona (sincronização do histórico)
- feat(chat): foto protegida — mídia de risco vai por link com validade (padrão 1 dia, escolhida pelo atendente) em vez de imagem no WhatsApp; página /f/:hash, revogar e visualizações na bolha
- feat(relatórios): relatórios respeitam a empresa selecionada; quadro Por empresa e dimensão Empresa no relatório personalizado
- feat(chat): histórico anterior ao painel trazido da Evolution conforme a conversa é rolada — sem duplicar, sem automação, sem cobrança e fora dos relatórios; mídia baixada em fila
- feat(ia): orçamento mensal de IA da plataforma com alertas 50/80/100% e corte ao esgotar; checklist da conta do fornecedor e plano do agente de IA
- fix(chat): foco do teclado ao alternar nota/mensagem e na legenda da mídia; atalho Orçamento ao lado da Nota interna; Pagamentos vai para Relatórios
- feat(ranking): pontuação composta 0–100 (faturamento, vendas, conversão suavizada, satisfação, TMA) com pesos ajustáveis; colunas Pontuação e Faturamento
- feat(relatórios): faturamento por origem (Pix automático × pago por fora × no encerramento) e estornos do período
- feat(orçamentos): tela Orçamentos (totais por situação, Pix automático × por fora, filtros) e selo Pago na lista de conversas
- feat(orçamentos): validade em horas (padrão até o fim do dia), cancelamento da cobrança no Asaas após 10 min de tolerância e conferência de pagamentos
- feat(orçamentos): pagamento vira venda na hora, encerramento absorve sem duplicar, estorno; motivo obrigatório separado por resultado; lista de conversas carrega as páginas seguintes
- feat(orçamentos): pagamento vira venda na hora, encerramento absorve sem duplicar, estorno; motivo obrigatório separado por resultado; lista de conversas carrega as páginas seguintes

## 1.2.1 — 2026-10-14

- fix(relatórios): filtro de consultor inclui atendimento que ele atendeu e a automação encerrou (targetId = quem atendeu), com backfill do histórico
- fix(modelos): Aplicar aos clientes casa motivo ignorando emoji/acento e renomeia o antigo (mantém histórico); filtro de motivo lista os desativados
- feat(orçamentos): Pix automático pelo Asaas da empresa (recurso pix_payments) — conexão com webhook cadastrado sozinho, cobrança gerada no orçamento com CPF da ficha do contato, baixa automática e aviso no painel

## 1.2.0 — 2026-10-14

- feat(orçamentos): orçamento no chat com link seguro /o/:hash, página pública com Pix, pagar agora e envio de comprovante
- feat(modelos): Aplicar aos clientes — replica perfis, motivos Comprou/Não comprou e tags do modelo em clientes existentes, com prévia
- feat(fluxos): bloco API externa (campos do JSON em variáveis, botão Testar), lixeira no card, seleção múltipla com barra de ações e novos atalhos
- feat(fluxos): Encerrar conversa com Comprou/Não comprou, motivo e valor (crédito do dono); conflitos de tag nos modelos de perfil

## 1.1.0 — 2026-10-14

- feat(relatórios): metas mensais por consultor, satisfação no ranking, ranking e pesquisa como recursos de plano e proteção dos relatórios contra pico
- feat(satisfação): até 2 perguntas adicionais, uma por vez, pela fila anti-bloqueio do número
- fix(números): remove intervalo Rápido (1–2s); mínimo no QR passa a 3s e quem estava nele vai para Moderado
- feat(satisfação): pesquisa CSAT/NPS no encerramento com recusa sem insistência e relatório por consultor
- feat: ranking de consultores, motivos de encerramento, transmissões, promoções e ajustes de plano
- feat: tags no encerramento e em massa, tags no modelo de perfil, Pix com "Copiar chave Pix", Evolution com patch de botões e restart
- feat(números): detecta número que envia mas parou de receber, avisa com passo a passo e botão Reiniciar conexão
- feat(modelos): cores dos motivos de não compra no modelo de perfil e no cliente que nasce dele
- feat(chat): som ao chegar mensagem para quem enxerga a conversa
- fix(equipe): tabela rola na horizontal em vez de cortar a coluna de ações (chave de redefinir senha)
- feat(respostas-rápidas): sai na hora, sem a contagem com Cancelar/Editar
- feat(encerramento): Encerrar verde e sempre à vista; Comprou exige valor, Não comprou exige motivo; cor por motivo
- feat(empresas): "Todas" para quem opera várias empresas; Equipe mostra o acesso efetivo
- feat(clientes): busca, filtros e ordenação na listagem do dono
- chore: permissão do Claude Code para consulta somente leitura em produção
- fix(billing): banner e chat usavam a unidade errada do plano ("92% do plano" falso)
- fix(web): aspas no JSX dos modelos de perfil quebravam o next build (react/no-unescaped-entities)
- feat(clientes): modelos de perfil (verticais) + cobrança híbrida/vencimentos; remove "não oficial" dos textos
- feat(marca): white-label — marcas/vertentes por domínio ou por deploy
- feat(conversas): marcar como não lida (conversa ou a partir de uma mensagem)
- feat(chat): velocidade dos áudios 1x/1.5x/2x, global e persistida
- fix(conversas): card da lista com a mesma altura e responsável em todas as abas
- fix(conversas): ler no celular atualiza as não-lidas do painel
- fix(envio): Tentar novamente manda de verdade e passa para a frente da fila
- fix(aquecimento): reconectar o mesmo telefone continua o aquecimento de onde parou
- fix(fluxos): disparo manual avisa quando o fluxo falha no começo
- fix(fluxos): fluxo disparado à mão conta como atendente no envio frio e avisa o que impede
- fix(conversas): recém-encerrada aparece em Encerradas sem F5
- fix(conversas): encerrar mantém a aba da lista e fecha a conversa
- feat(envio): mensagem segurada pela proteção do número sai em segundo plano sem expirar
- fix(aquecimento): limites da primeira semana mais folgados
- feat(envio): ✓ na hora, digitação por atendente, 10 contatos frios/dia e regras claras
- fix(encerrar): organiza o formulário de encerramento
- feat(motivos): nova lista padrão de motivos de perda e tela refeita
- feat(clientes): vencimento do plano e dados cadastrais do cliente
- feat(numeros): intervalo e limites de envio só para o dono do sistema
- feat(clientes): cliente novo nasce com os motivos de perda padrão
- Revert "feat(respostas): respostas rápidas padrão no cliente novo e fixar no topo"
- feat(respostas): respostas rápidas padrão no cliente novo e fixar no topo
- Revert "feat(fluxos): fluxos padrão no cliente novo e fixar fluxo no topo"
- feat(fluxos): fluxos padrão no cliente novo e fixar fluxo no topo
- feat(fluxos): excluir fluxos em lote com confirmação digitada
- fix(realtime): socket reconecta quando o dono entra num cliente
- fix(avisos): dono do sistema não recebe os próprios avisos globais
- fix(auth): sessão expirada leva ao login em vez de "Token inválido"
- fix(whatsapp): "digitando" não aparecia porque a conta conectava offline
- feat(whatsapp): "digitando" simulado nos envios do atendente que ninguém digitou
- feat(whatsapp): "digitando" do atendente com começo e fim e tempo humano na automação
- feat(empresas): dono gerencia empresas/unidades do cliente pela tela Clientes
- test(permissoes): atendente padrão tem numbers.manage desde agent_default_permissions
- feat(whatsapp): mais proteção anti-banimento no número não oficial
- feat: proteção anti-banimento na Evolution, motivos de perda e cobrança via Asaas (PIX + cartão)
- feat(avisos): avisos globais do dono + encerramento sem campos obrigatórios
- fix(chat): conversa encerrada sai da lista na hora e a aba acompanha encerrar/reabrir
- feat(empresas): multi-empresa/unidades com seletor no menu e fila agrupada por atendente
- feat(web): máscara de R$ no lançamento da venda e no formulário de plano
- feat(relatorios): detalhamento de vendas filtrável e linha de item mais larga no encerramento
- fix(chat): resposta a status com selo, miniatura e mídia guardada
- feat(crm): venda em lista de itens, permissões padrão do atendente e pizza sem corte
- feat(relatorios): seção Vendas lida da tabela sales (faturado, ticket médio, por atendente)
- fix(chat): preserve conversation list on send and fix pagination/sorting order
- feat(crm): add sale fields on ticket close, zoomable media viewer, and direct phone starter
- fix(numeros): recadastro acha o número excluído com ou sem o nono dígito
- feat(chat): foto do contato ampliada ao clicar no avatar (cabeçalho do chat e ficha do contato)
- fix(numeros): excluir número arquiva em vez de apagar; recadastrar o mesmo telefone na mesma conta traz o histórico de volta
- fix(financeiro): MRR conta assinatura paga presa em trialing; invoice.paid re-sincroniza a assinatura
- chore(git): main = produção, develop = desenvolvimento; deploy só da main commitada
- fix(agenda): nome da agenda não se perde quando a Evolution o troca pelo nome de perfil do WhatsApp
- feat(busca): contatos e agenda sem acento, por palavras e telefone com máscara; agenda virtualizada com scroll infinito
- fix(evolution): editar/apagar usam o remoteJid gravado pela Evolution (LID), não o montado do telefone
- feat(chat): editar mensagem de qualquer origem com uma permissão só (própria, de colega, do celular, da automação)
- feat(chat): editar a própria mensagem enviada (permissão conversations.edit_message); fix: resposta rápida sai com a assinatura
- feat(nova-conversa): agenda do celular navegável no modal (lista alfabética paginada, filtro, marca quem já é contato)
- feat(envio): nova conversa (disparo ativo), templates Meta no composer e no lembrete; sync da agenda do celular
- feat(envio): 1ª mensagem com o número ocioso também espera um sorteio do perfil
- feat(envio): intervalo do número conta da entrega e atraso do Conteúdo vira piso; chat: visualizador de imagem e vídeo; fluxos: variáveis na base da IA
- feat(variaveis): variáveis globais da empresa (CRUD, criação inline nos menus); envio: intervalo Moderado 3–5s
- feat(variaveis): filtros e valor padrão nas variáveis; atalhos "Mais usadas" no menu e no chat
- feat(marca): logo horizontal VOGO.CHAT no login e telas de conta; e-mail do login sem pré-preenchimento
- feat(agendamento): agendar mensagem na conversa com envio por job de 1 minuto
- feat(variaveis): empresa, saudação, primeiro nome e campos da ficha em fluxos, respostas rápidas, campanhas e chat
- feat(fluxos): pausar congela o fluxo e continuar segue de onde parou; menu de pausa na barra do campo
- feat(contatos): agenda do celular por número (phonebook_entries) para o contato nascer com o nome salvo
- fix(mensagens): ordem da conversa, edição cifrada, edição pelo evento próprio e nome do contato protegido
- feat(envio): intervalo padrão mais rápido por provider, sem teto diário e sem aquecimento
- feat(atendimento): bloco A — abas da fila, nota interna em abas, assinatura em negrito, campo expansível e campos livres na ficha
- feat(atendimento): limpa o cabeçalho do chat e troca robô por fluxo nos textos da pausa
- feat(envio): teto diário só para envio proativo, sem teto por padrão e aquecimento só no não oficial
- fix(fluxos): escapa aspas no texto do randomizador (quebrava o lint do next build)
- feat(atendimento): citação em anexos/voz na Evolution, ícone de mídia na prévia e nome do contato na citação (tarefa 9)
- feat(atendimento): apagar mensagem e limpar histórico com registro de auditoria (tarefa 8)
- feat(atendimento): notas internas em qualquer conversa, Alt+N e atendente com permissão de nota (tarefa 7)
- feat(planos): plano gratuito, ciclo anual/personalizado e limites ilimitados de fluxos e respostas rápidas
- feat(fluxos): randomizador em percentual (soma 100%) e Voltar do editor com aviso de não salvo
- fix(conversas): não serializa queueSeq (BigInt) nem raw no payload da mensagem
- feat(atendimento): limita a 2 tags no card da fila com +N e tooltip (tarefa 6)
- feat(departamentos): departamentos, fila por departamento e integração com fluxos (tarefa 5)
- fix(web): erros de ESLint que quebravam o build de produção
- feat(fluxos): desfazer/refazer, Ctrl+S e aviso de alterações não salvas (tarefa 4)
- feat(envio): fila única com ordem por conversa, limites, retry e reconexão (tarefa 3)
- feat(horarios): quadro de horários, faixas, fechado e boas-vindas (tarefa 2)
- feat(fluxos): Menu, Ação e Atraso completos; exportação e cópia em lote (tarefa 1.7)
- feat(chat): pausar o robô só na conversa aberta (tarefa 1.5)
- feat(fluxos): Conteúdo com várias mensagens e bloco Conectar com outro fluxo (tarefa 1.4)
- fix(chat): correção do websocket das mensagens
- refactor(arquitetura): separar o que entra pelo provider; chat com cara de chat
- fix(chat): filtros recolhidos, IA sabe com quem fala, áudio espera ter dados
- fix(acesso): permissões aplicadas nas telas e escopo de números visível
- feat(chat): responder mensagem, inclusive resposta a status
- feat(chat): barra de atalhos abaixo do campo, com fluxo, emoji, menção e assinatura
- feat(conversas): uma conversa por pessoa, vários atendimentos dentro dela
- fix(conversas): não lidas, tempo real, cabeçalho e permissão de números
- feat(painel): recolher o painel da direita de dentro dele
- feat(financeiro): cadastrar custo por plano e por linha; editar cliente
- feat(planos): reajuste programado de quem já assina
- feat(planos): criar, editar e desativar planos pelo painel do dono
- feat(painel): logo VOGO.CHAT no menu, dados da conversa à mão e pastas que fecham
- feat(conversas): conversa inteira acessível, fila por tempo de espera e lista compacta
- feat(conversas): encerrar em massa e histórico do atendimento
- feat(painel): respostas rápidas viram módulo, lista compacta e preferências que ficam
- feat(chat): ver imagem sobre a conversa, sem abrir aba nova
- feat(chat): prévia da mídia antes de enviar, com marcação em imagem
- feat(áudio): onda sonora pronta ao abrir, guardada entre sessões
- fix(áudio): decodificar a onda sem roubar a saída de som do primeiro play
- fix(mídia): servir Range request — áudio não tocava na primeira tentativa
- feat(áudio): microfone no lugar do enviar e onda sonora na gravação e na escuta
- fix(chat): mensagem enviada pelo celular do cliente aparece no histórico
- fix(áudio): descartar realmente descarta, e onda sonora durante a gravação
- fix(acesso): dono do sistema tem todas as permissões na origem
- fix(perfis): perfil padrão acompanha o catálogo e a tela mostra o que ele libera
- fix(fluxos): alfinete preenchido quando o atalho está ativo
- fix(fluxos): alfinete mostra a ação do clique, não o estado
- feat(fluxos): escolher quais aparecem como atalho no chat
- feat(chat): foto de perfil do contato
- fix(transmissão): CampaignsModule precisa do BillingModule
- fix(transmissão): exportar SendPacer do WhatsAppModule
- fix(sessão): corrida na renovação derrubava o usuário a cada 15 minutos
- fix(api): registro inexistente responde 404, não 500
- feat(acesso): restrição de atendente por número de WhatsApp
- fix(acesso): aplicar as três permissões que não bloqueavam nada
- feat(acesso): perfis de acesso configuráveis por cliente
- feat(fluxos): duplicar no mesmo cliente, exportar e importar entre clientes
- fix(backup): registrar o tamanho do dump no log
- fix(backup): configuração do rclone por ambiente, sem arquivo montado
- fix(plano): botão desabilitado explica o motivo
- fix(mídia): volume compartilhado para STORAGE_DRIVER=local
- fix(produção): deploy determinístico — Prisma, seed, Caddy e envio de código
- fix(infra): abrir 80/443 antes do REJECT no iptables
- feat(contato): ficha com e-mail, endereço e duas observações
- feat(respostas rápidas): anexo por resposta — áudio, foto, vídeo ou documento
- feat(chat): atalhos de mídia acima do campo e gravação de áudio no navegador
- fix(infra): bootstrap-server.sh recusa rodar fora do Linux
- feat(infra): bootstrap-server.sh — prepara servidor Ubuntu/Oracle ARM em um comando
- docs: Oracle Cloud Always Free como opção de início — imagens verificadas em arm64 e condições de uso
- feat(infra): scripts/prepare-prod.sh — gera .env.production e acerta os domínios
- feat(equipe): convite por link copiável — cadastrar a equipe deixa de exigir e-mail
- test(cobrança): ciclo de inadimplência verificado com test clock do Stripe
- fix(cobrança): stripe:sync não subia e faturas se sobrescreviam; checkout verificado
- feat(infra): backup diário automatizado, com envio remoto e restauração testada
- docs: checklist de entrada em produção (Stripe, Meta, Resend, servidor e o que falta antes de faturar)
- fix(agendamento): "Não entendi" era infinito — agora chama um humano após 3 tentativas
- fix(números): aquecimento pegou número já estabelecido e travou o teto em 20/dia
- feat(cobrança): encerramento com resultado e ledger contando conversa E mensagem
- feat(fluxos): fluxos padrão do cliente e aviso de fora do expediente
- feat(configurações): horário de funcionamento do cliente, com fuso e chave de atendimento
- feat(números): proteção contra bloqueio e banimento — ritmo, teto diário e aquecimento
- docs: avaliação do documento de funções — o que já temos e o que falta para o primeiro cliente
- feat(ia): bloco de IA conversa com o contato, com limite de turnos como freio de custo
- fix(ia): copiloto devolvia vazio e o ledger zerava o custo
- feat(ia): AI_BASE_URL — qualquer endpoint compatível (Ollama local, Groq, Gemini, OpenRouter)
- fix: erro de provider legível no chat e build da web fora do cache do dev
- feat(ia): copiloto do atendente e bloco de IA nos fluxos, cobrados por interação
- fix(agendamento): o id do botão nunca chegava ao motor — lembrete agora é interativo de verdade
- feat(observabilidade): log estruturado, requestId ponta a ponta, filtro global de erros e Sentry opcional
- test: 108 testes unitários nos pontos de risco (adapters, agenda, fluxos, quota, DSL de relatórios)
- feat: menus interativos — botões/lista na Meta, lista numerada na Evolution; motor e lembretes aceitam id do botão, número ou texto
- feat: máscara de telefone (+55 (62) 99999-8888) no profissional e no cadastro de número; valor salvo só com dígitos
- fix(scheduling): DTOs de edição validados (Partial<> desligava o ValidationPipe → 500); front envia só campos editáveis
- feat(scheduling): telas Agenda (dia por profissional, semana, status, remarcar) e Profissionais/serviços/lembretes; modal de agendamento com disponibilidade real; botão Agendar e ficha do cliente no chat; bloco Agendar no editor; nunca oferecer horário passado; docs/13
- feat(scheduling): bloco 'Agendar horário' no motor de fluxos (serviço → profissional → horário → confirmação, 'mais', cancelar, saídas done/fallback)
- feat(scheduling): modelo (profissionais, horários, serviços, agendamentos, preferências), disponibilidade, criação com anti-conflito, lembretes ao cliente e aviso ao profissional (job por minuto), resposta 1/2 ao lembrete, feature 'scheduling'; sendToContact/sendToPhone; start:all/stop:all
- chore: pnpm up / pnpm down / pnpm logs para rodar tudo com um comando
- feat: contas e e-mail — convites (equipe e admin de cliente), esqueci/redefinir/trocar senha, MailService (Resend, log em dev), e-mails de plano/cobrança/suspensão; fix Redis adapter connect
- feat(infra): Dockerfiles multi-stage, compose de produção (Caddy/HTTPS, réplicas), Socket.IO Redis adapter, /health, trust proxy, shards Evolution, CI, docs/11
- feat(reports): visão pronta (KPIs + conversas/dia, por atendente, origem, campanha/tags) e construtor recolhido; fix série por dia com datas ISO
- fix: tempo real — socket manda o token atual a cada reconexão; mensagens e notas entram no cache ao enviar; nota devolve autor; ícone de enviar unificado
- fix: cliente da API trata corpo vazio como null (faixa do fluxo some ao parar); aba Fluxos marca o fluxo rodando na conversa
- feat(flows): variáveis descobríveis — 'Inserir variável', Perguntar cria variável explicitamente, ação Definir variável, seletor na Condição, lista nas configurações; drag-and-drop da paleta
- feat: tags de contato (permanentes) + auto-recuperação de sessão Evolution
- feat: dono — tela Clientes e 'Entrar como' (impersonação)
- fix: dono do sistema (sem tenant) — TenantGuard com @NoTenantOk, /billing/usage sem plano, menu e rota inicial do dono
- feat(flows): editor visual, lista, aba Fluxos no chat, faixa 'em automação' e docs
- feat(flows): modelo, motor de execução, API e feature por plano
- feat: gerente, cadeado (notas internas), financeiro completo do dono, densidade visual
- feat: cobrança com Stripe — checkout, troca de plano, portal, webhooks, excedente na fatura, carência/suspensão, margem
- feat: posse do atendimento — assumir (atômico), transferir, devolver à fila, visão por atendente
- feat: tela de Relatórios — construtor, gráficos (Recharts 3), tabela, CSV, salvos
- feat: origem do lead — referral de anúncio, tags automáticas, filtro e relatório por campanha
- feat: seleção de tema em Configurações › Aparência
- fix: tema claro (Semáforo) como padrão; escuro é opcional
- feat: tema Semáforo (claro) + Sala de controle (escuro) com toggle; sinalização de estado
- fix: entrega única — ledger idempotente, sem reenvio de mensagem já entregue; loading em todos os botões
- fix: QR não regride após conectar; 'connecting' pós-pareamento não derruba número; QR novo para instância deslogada
- feat: bloqueia envio com número desconectado e permite reenviar mensagens que falharam
- feat: feedback de navegação — barra de progresso, menu ativo imediato, skeletons, fade-in
- fix: não reconectar instância Evolution já aberta (evita conflict/replaced)
- fix: webhooks grandes da Evolution (413), polling do QR e telefone real ao conectar
- feat: mídia — receber/exibir/enviar imagem, áudio, vídeo e documento
- feat: telas de Tags, Equipe, Plano e uso e Configurações (respostas rápidas)
- feat: tela de Números (QR, troca de provider), infra local com Colima, docs completas
- chore: scaffold inicial do Atendo (api NestJS, web Next.js, shared, infra)

## 1.0.0 — 2026-10-13

Primeira versão numerada. Inclui:

- Tags no encerramento: motivos de não compra viraram tags; só as marcadas "Exibir no encerramento" aparecem no Comprou / Não comprou
- Tela de Tags com busca, filtros, seleção em massa (encerramento, Kanban, cor, excluir) e criação de várias com cor individual
- Modelo de perfil com tags completas (cor, Kanban, encerramento, ordem)
- Chaves Pix da empresa e envio pelo chat
- Pastas de respostas rápidas abertas por padrão
- Evolution: botões nativos visíveis no celular e restart que recupera conexão travada
