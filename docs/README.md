# Documentação do Atendo

| Documento | Para quem | O que responde |
|---|---|---|
| [01 — Visão geral](01-visao-geral.md) | Todos | O que é o produto, quem usa, como os conceitos se relacionam |
| [02 — Rodando local](02-rodando-local.md) | Dev | Passo a passo do zero até ver o painel funcionando, e como resolver os erros comuns |
| [03 — Arquitetura](03-arquitetura.md) | Dev | Monorepo, módulos, fluxo de uma mensagem, filas, tempo real, segurança |
| [04 — Providers WhatsApp](04-providers-whatsapp.md) | Dev / Operação | Como funcionam Meta e Evolution, como trocar, como autenticamos webhooks |
| [05 — Planos, uso e cobrança](05-planos-e-cobranca.md) | Dev / Negócio | Ledger, quota, alertas, excedente, como não ter prejuízo |
| [06 — Modelo de dados](06-modelo-de-dados.md) | Dev | Tabelas, relações e por que cada uma existe |
| [07 — API](07-api.md) | Dev / Integrações | Endpoints, autenticação, exemplos com curl |
| [08 — Front-end](08-frontend.md) | Dev | Estrutura do Next, layout de colunas, estado, tempo real |
| [09 — Roadmap](09-roadmap.md) | Todos | O que está pronto e o que falta, em ordem |
| [10 — Fluxos de automação](10-fluxos-de-automacao.md) | Dev / Cliente | Blocos, gatilhos, motor, editor, API |
| [Fluxos — referência técnica](fluxos.md) | Dev | Arquitetura editor/motor, como criar um bloco, status dos blocos do construtor |
| [Envio — fila, ordem e ritmo](envio.md) | Dev / Operação | Fila única, ordem por conversa, limites por conexão, retry, reconexão, respostas rápidas e valores padrão |
| [Empresas e unidades](empresas.md) | Dev / Cliente | Matriz e filiais: números por empresa, quem opera cada uma, seletor do menu e limite do plano |
| [Grupos restritos](grupos.md) | Dev / Cliente | Opt-in estrito de grupos do WhatsApp: descarte no webhook, grupos só como destino de transmissão, travas antiban |
| [Departamentos](departamentos.md) | Dev / Cliente | Departamentos, quem vê qual fila, transferência entre departamentos e integração com o Distribuidor/Ação |
| [Editar mensagem enviada](editar-mensagens.md) | Dev / Cliente | Permissão `conversations.edit_message`, prazo de 15 min do WhatsApp, Evolution × Meta, auditoria do texto anterior |
| [Mídia no Cloudflare R2](midia-no-r2.md) | Dev / Operação | Bucket privado, 302 para URL pré-assinada, migração do disco sem buraco (fallback + script), passo a passo no R2 e no servidor |
| [Auditoria automática (plano)](auditoria-por-ia.md) | Produto / Dev | Proposta: sinais da operação sem IA + auditoria por IA com checklist, prova conferida e calibração; números de produção e custo por modelo |
| [Troca do número de envio](troca-de-numero.md) | Dev / Cliente | API oficial: a mesma conversa passa a enviar por outro número oficial; resposta por qualquer número cai nela; janela de 24h por número; permissão `conversations.switch_number` |
| [Apagar mensagem e limpar histórico](apagar-mensagens.md) | Dev / Cliente | Quem pode apagar, apagar para todos (Evolution) × só no painel (Meta), registro de auditoria e conteúdo original |
| [Histórico anterior ao painel](historico-de-mensagens.md) | Dev / Cliente | Mensagens de antes de conectar o número, trazidas da Evolution conforme a pessoa rola: sem duplicar, sem automação, sem cobrança |
| [Foto protegida](foto-protegida.md) | Dev / Cliente | Foto de remédio/receita por link com validade em vez de mídia no WhatsApp: menos risco de banimento |
| [Variáveis `{{...}}`](variaveis.md) | Dev / Cliente | Variáveis comuns a fluxos, respostas rápidas, campanhas e chat: empresa, saudação, primeiro nome, campos da ficha |
| [Agendamento de mensagens](agendamento-de-mensagens.md) | Dev / Cliente | Atendente agenda uma mensagem para sair depois; job de 1 minuto, regras de envio, cancelamento |
| [Orçamentos](orcamentos.md) | Dev / Cliente | Orçamento gerado no chat vira link seguro `/o/:hash`; página pública com Pix, pagar agora e envio de comprovante |
| [Contatos isentos de ticket](contatos-isentos.md) | Dev / Cliente | Telefones que nunca abrem atendimento: "Conversas livres" nos filtros, sem fila nem automação, fora dos relatórios |
| [Donos do sistema](donos-do-sistema.md) | Dev / Dono | Quem é dono (super_admin ou marcação), menu de dono + do cliente, "Ver cliente", acesso amplo, convidar/vincular/tirar dono |
| [Uma pessoa em várias empresas](multiempresa.md) | Dev / Dono | Login principal + vínculos por empresa, seletor "Minhas empresas" (Ctrl+K), o que é da pessoa e o que é da empresa |
| [Chat interno da equipe](chat-interno.md) | Dev / Cliente | Widget flutuante de conversa direta/grupo entre a equipe, histórico permanente e auditoria |
| [Avisos do sistema](avisos.md) | Dev / Dono | Avisos globais do super_admin: popup ao vivo, sino no menu e tela de publicação |
| [Metas de consultores](metas.md) | Dev / Cliente | Meta mensal por consultor (padrão + individual), atingimento, ritmo esperado, projeção e ranking |
| [Relatório diário por e-mail](relatorio-diario.md) | Produto / Dev | Resumo do dia anterior + ranking da equipe às 7h para quem marcar; funcionalidade de plano `daily_report` |
| [Relatórios sem pico](relatorios-desempenho.md) | Dev / Ops | Limite de consultas simultâneas, cache curto, teto de período e regras para relatório novo |
| [Pesquisa de satisfação](pesquisa-de-satisfacao.md) | Dev / Cliente | CSAT/NPS no encerramento: escalas, recusa sem insistência, interceptação da resposta, relatório por consultor |
| [Escalas e acessos temporários](escalas.md) | Dev / Cliente | Escalas 12x36/44h/custom, login bloqueado fora do turno, liberação de plantão, contas temporárias que expiram sozinhas e calendário mensal/semanal com folga, turno extra e troca |
| [Registro de acessos](registro-de-acessos.md) | Dev / Cliente | Auditoria de login: quem esteve logado em cada dia, calendário por pessoa, tentativas barradas pela escala |
| [Horários e boas-vindas](horarios.md) | Dev / Cliente | Quadro de horários, faixas, estabelecimento fechado, boas-vindas e integração com fluxos |
| [Ligações](ligacoes.md) | Dev / Cliente | Aviso de ligação no WhatsApp (quem liga e para qual número), ligação perdida, por que não dá para atender no painel |
| [11 — Infra de produção e escala](11-infra-producao.md) | Dev / Ops | Docker, compose de produção, dimensionamento para 500 clientes, migração gradual |
| [12 — Contas e e-mail](12-contas-e-email.md) | Dev / Operação | Convites, esqueci/trocar senha, e-mails transacionais (Resend) |
| [13 — Agendamento](13-agendamento.md) | Dev / Cliente | Profissionais, serviços, agenda, marcação pelo WhatsApp, lembretes ao cliente e ao profissional |
| [14 — Qualidade e observabilidade](14-qualidade-e-observabilidade.md) | Dev / Ops | Testes automatizados, logs estruturados, erros e rastreio em produção |
| [15 — IA](15-ia.md) | Dev / Negócio | Copiloto do atendente, bloco de IA nos fluxos, guarda-corpos, custo e cobrança por interação |
| [Transcrição de áudio](transcricao-de-audio.md) | Dev / Cliente | Botão Transcrever no áudio do chat: sob demanda, fornecedor, custo e configuração |
| [16 — Lacunas para o primeiro cliente](16-lacunas-primeiro-cliente.md) | Produto | O que o documento de funções pede, o que já existe e o que falta, em ordem de risco |
| [17 — Entrada em produção](17-entrada-em-producao.md) | Você / Ops | Checklist de go-live: o que criar no Stripe, na Meta, no Resend e no servidor |
| [18 — Perfis de acesso](18-perfis-de-acesso.md) | Dev / Produto | Permissões configuráveis por cliente: catálogo, guards e as travas contra escalada |
| [20 — Modelos de perfil](20-modelos-de-perfil.md) | Dev / Produto | Verticais (Farmácia, Clínica…): perfis, respostas e fluxos com que o cliente nasce; import/export em JSON |
| [19 — Marcas e vertentes](19-marcas-e-vertentes.md) | Dev / Negócio | White-label: como subir uma nova vertente (ex.: clínicas) com outra logo, cores e domínio, e o que ainda é compartilhado |
| [21 — Site (landing page)](21-site.md) | Dev / Marketing | App `apps/site`: landing pública da VogoChat em domínio próprio, seções, onde editar textos, deploy |
| [Fila de atendimento](fila-de-atendimento.md) | Dev / Cliente | Robô distribui a fila por igual até o limite por atendente; atendente não puxa; pausa (almoço, reunião) |
| [Redistribuição automática](redistribuicao-automatica.md) | Dev / Cliente | Conversa sem resposta há X min vai para o atendente online menos ocupado; tempo cresce da base ao teto conforme a carga |
| [Quem recebe automaticamente](distribuicao-por-numero.md) | Dev / Cliente | Por número: só os marcados recebem da fila, Distribuidor e redistribuição; o resto vê e assume na mão |
| [Agente de IA com etapas](agente-ia.md) | Dev / Cliente | Tela Agentes de IA: persona, roteiro em etapas, ferramentas do sistema (transferir, etiquetar, ficha, encerrar), simulador e o bloco IA modo Agente |
| [22 — Agente de IA](22-agente-ia.md) | Dev / Produto | Plano: agente que atende e negocia com ferramentas e limites, e onde mais a IA entra no produto |
| [Manual: testar a IA (PDF)](manuais/teste-ia-completo.pdf) | Cliente / Suporte | Como liberar cada serviço de IA num cliente e o roteiro de testes (Argumentar, Deixar a IA vender, arquivos, fotos, áudio, IA de vendas) e como medir o custo |
| [IA vendedora](ia-vendedora.md) | Produto / Dev / Cliente | Botão "Deixar a IA vender" no chat: o agente vendedor continua a conversa com técnicas de venda e devolve ao vendedor; fase 2 (aprender com as vendas) planejada |
| [IA de vendas](ia-vendas.md) | Produto / Dev / Cliente | Classifica o cliente (quente, esfriando, objeção, perfil) com dica ao vendedor e confere o "comprou" do encerramento; quem vê, custo, API |
| [IA de negociação](ia-negociacao.md) | Produto / Dev | Plano: a IA continua as negociações depois do orçamento, aprende com o melhor vendedor da loja e usa psicologia de venda com travas |
| [Novo projeto: CRM para clínica](novos-projetos/crm-clinica.md) | Produto / Dev | Briefing para outro agente: CRM de clínica médica com as regras e lições do Atendo (escopo, dados, LGPD, fases, CLAUDE.md inicial) |
| [Novo projeto: Sales Coach](novos-projetos/sales-coach.md) | Produto / Dev | Produto separado: intenção de venda em tempo real no WhatsApp (alertas ao vendedor), raio-X, cartão semanal e treino; repo `sales-coach` |
| [Novos projetos e lições do Vogo](novos-projetos/README.md) | Todos | Repositórios `clinica-crm` e `sales-coach` criados com a base do Vogo; manual genérico de lições |
| [23 — Evolution: desempenho](23-evolution-desempenho.md) | Ops | Incidente de CPU de 16/10/2026: índices no banco da Evolution, teto do histórico, manutenção de `shared_buffers` e limite de CPU |
| [24 — Auditoria da Evolution](24-auditoria-evolution.md) | Dev / Ops / Negócio | Banimentos, desconexões e webhooks travando: causas confirmadas no código da Evolution 2.3.7, correções priorizadas e alternativas (base segue no QR; Cloud API só por cliente) |
| [25 — Atualização da Evolution e CVE-2026-48063](25-estrategia-atualizacao-evolution.md) | Dev / Ops | 2.3.7 × 2.4.0-rc2 × develop, Baileys rc.9→rc14, backport da CVE, matriz de risco, testes e piloto (proposta aguardando autorização) |
| [26 — Backport da CVE-2026-48063](26-backport-cve-2026-48063.md) | Dev / Ops | Patches no build da Evolution 2.3.7 (Baileys rc.9), testes de regressão, evidências, deploy e rollback |
| [27 — Deploy isolado da Evolution](27-deploy-evolution.md) | Ops | Deploy comum não recria Evolution/Postgres/Redis; `deploy-evolution.sh` (build, up, rollback) e testes |
| [28 — Estabilização da conexão](28-estabilizacao-conexao.md) | Dev / Ops | Etapas dos P0/P1: prazos na Evolution, restart com trava, 401/402/403/406, registro e ordem do connection.update, sonda de sessão zumbi |
| [29 — Reconexão na Evolution](29-reconexao-evolution.md) | Dev / Ops | Guarda de conexão na 2.3.7: uma conexão por instância, gerações de socket, backoff com jitter, 440 sem disputa, medições antes/depois e piloto |
| [30 — Testes locais](30-testes-locais.md) | Dev / Ops | `pnpm test:local`: mocks da guarda, carga sintética (100/500/1.000), laboratório de reconexão, roteiro com WhatsApp real e critérios de aprovação da etapa 3 |
| [31 — Migração para a Meta oficial](31-migracao-meta-oficial.md) | Negócio / Ops | App novo no portfólio já verificado do sócio, convivendo com o sistema antigo; primeiro número de teste e migração cliente a cliente |
| [32 — Checklist de segurança](32-checklist-seguranca.md) | Dev / Ops | 20 itens auditados (código + produção), prioridades e o que falta |
| [33 — Operação segura em produção](33-operacao-segura-producao.md) | Dev / Ops | Leitura só com `atendo_ro`, escrita só pelo `write.sh` (simulação, contagem esperada, registro) |
| [34 — Condomínios e operações sem venda](34-condominios.md) | Produto / Dev | Análise do produto para operação sem venda (condomínio) e plano por fases: unidades, chamados com protocolo, comunicados, relatórios do síndico |
| [35 — Retomada do deploy v1.10.0](35-retomada-deploy-v1.10.md) | Ops | Onde paramos em 29/10 e o passo a passo para terminar o deploy, o webhook do Asaas e a migração da mensalidade por Pix |
| [36 — Fechamento financeiro](36-fechamento-financeiro.md) | Produto / Dono | A receber × recebido do mês, clientes em atraso (filtros e ações), custos fixos, folha, pró-labore, caixa e a parte de cada sócio no fechamento |
| [37 — VogoPartners](37-vogopartners.md) | Negócio / Dono | Programa de parceiros (um nível): faixas de comissão por cliente ativo, instalação semanal, portal do parceiro, pagamento por Pix com autenticador e validação de saque no Asaas |
| [38 — Segmentos](38-segmentos.md) | Produto / Dev | Avaliação por segmento (vendas, administradora, jurídico): vocabulário pelo `salesEnabled` (`useVocab`), o que foi corrigido e backlog (supervisão, carteira, modelos de perfil) |
| [39 — Análise do app na Meta](39-app-review-meta.md) | Operação | App Review para o cadastro sem chaves: permissões (`whatsapp_business_management`, `whatsapp_business_messaging`, `business_management`), roteiro do vídeo, passo a passo do envio e textos em inglês |
| [Desativar cliente](desativar-cliente.md) | Produto / Dev | O que para quando o dono desativa um cliente (sessões, números QR, envio, robô, cobrança) e como reativar |
| [Cadastro incorporado da Meta](meta-cadastro-incorporado.md) | Produto / Dev | Cliente conecta o número oficial pela janela da Meta, sem token nem IDs; o que configurar na Meta (Tech Provider, configuração do login) |
| [Gasto com a Meta](gasto-meta.md) | Produto / Dev | Painel do cliente com o gasto do mês na API oficial: estimativa na hora, valor real da Meta, projeção e orçamento com aviso |
| [Tickets internos](tickets.md) | Produto / Dev | Pedidos entre setores: responsável + participantes, congelar por motivo externo, transferir, linha do tempo e permissões |

Convenção: código em inglês, comentários e documentação em português.
