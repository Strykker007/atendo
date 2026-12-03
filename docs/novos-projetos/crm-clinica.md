# CRM para clínica médica — briefing para o agente que vai construir

> **Status:** esboço de 02/12/2026, nada implementado. Escrito a partir do que o VogoChat (Atendo)
> ensinou em produção. Feito para ser entregue ao agente que vai desenvolver: ele deve ler
> **inteiro** antes de começar, e as [decisões em aberto](#decisões-em-aberto) precisam de resposta
> do dono do produto antes da Fase 1.

## 1. O que é (e o que não é)

**É um CRM:** o sistema que faz a clínica **não perder paciente**. Acompanha cada pessoa desde o
primeiro contato (lead) até virar paciente recorrente: quem perguntou e não marcou, quem marcou e
faltou, quem fez avaliação e não fechou o procedimento, quem precisa voltar e não voltou.

**Não é:**

| Fora do escopo | Por quê |
|---|---|
| Prontuário eletrônico (PEP) | é regulado (CFM, certificação SBIS para dispensar papel), tem requisitos de assinatura digital e guarda de 20 anos. Se a clínica já usa um, integrar depois; nunca reimplementar no MVP |
| Faturamento TISS / guias de convênio | mundo à parte; o CRM só registra **qual convênio** o paciente usa |
| Financeiro completo (contas a pagar, DRE) | o CRM registra valor de orçamento e se fechou; o caixa fica no ERP/sistema da clínica |
| Atendimento de WhatsApp (inbox, filas, robô) | **já existe: é o VogoChat.** O CRM se integra a ele (ver [Canal](#5-canal-whatsapp-integrar-não-reconstruir)) |

A diferença para o VogoChat: o VogoChat é centrado na **conversa** (fila, atendente, mensagem).
O CRM é centrado na **pessoa e na oportunidade** (funil, próxima ação, histórico, retorno).

## 2. Para quem e o dia a dia

| Papel | O que faz no sistema |
|---|---|
| **Recepção / secretária** | cadastra lead, agenda, confirma, marca chegada/falta, cobra retorno pendente, registra tarefas |
| **Comercial / consultor** (clínicas de estética, odonto, cirurgia) | conduz o funil depois da avaliação: orçamento, follow-up, fechamento |
| **Profissional de saúde** | vê a própria agenda e o resumo administrativo do paciente (sem dado comercial que não precise) |
| **Gestor / dono** | funil, origem dos pacientes, no-show, ocupação da agenda, desempenho da equipe |

Um dia típico que o sistema precisa resolver:

1. Chega lead do Instagram pedindo valor de procedimento → vira **oportunidade** com origem, interesse e dono.
2. Recepção agenda a **avaliação** → oportunidade avança de etapa sozinha.
3. Véspera: confirmação automática pelo WhatsApp → paciente confirma com um toque.
4. Paciente não aparece → status **faltou**, tarefa automática "reagendar" para a recepção.
5. Paciente vai, recebe **orçamento** → follow-up programado em 2, 5 e 10 dias se não fechar.
6. Fechou → **plano de tratamento** (sessões). Terminou → **retorno** em 6 meses vira tarefa/mensagem no dia certo.
7. Gestor vê no fim do mês: de onde vieram os pacientes que **pagaram**, não só os que perguntaram.

## 3. Funcionalidades do MVP

### 3.1 Pacientes e leads (a ficha única)

- Uma **pessoa** só (paciente e lead são a mesma entidade em momentos diferentes; nada de duas tabelas que divergem).
- Dados: nome, telefone (E.164, normalizado na gravação), e-mail, nascimento, CPF opcional, convênio + carteirinha, origem, tags, campos personalizados, **consentimentos** (ver LGPD).
- **Linha do tempo** da pessoa: toda interação vira evento (mensagem resumida, agendamento, falta, orçamento, nota, tarefa concluída). É o coração do CRM.
- Deduplicação por telefone normalizado; mesclar duas fichas é ação explícita e registrada.

### 3.2 Funil de oportunidades (kanban)

Etapas padrão (a clínica pode renomear/adicionar, mas o sistema conhece os **tipos** de etapa para os relatórios):

`Novo lead → Em contato → Avaliação agendada → Compareceu → Orçamento enviado → Ganho | Perdido`

- Motivo de perda **obrigatório** e de uma lista da clínica (preço, distância, fechou com outro, sem resposta…). Sem isso o relatório de perda é inútil.
- Toda oportunidade tem **dono** e **próxima ação com data**. Oportunidade sem próxima ação aparece em vermelho — é o principal controle do CRM.
- Movimentos automáticos: agendou → "Avaliação agendada"; marcou presença → "Compareceu"; orçamento enviado → "Orçamento enviado". Etapa movida à mão também vale, e tudo fica no histórico.

### 3.3 Agenda

Reaproveitar o que o VogoChat já validou (`docs/13-agendamento.md` do Atendo):

- **Profissional** com horários por dia da semana (vários intervalos = pausas); **procedimento** com duração e preço; opcional **sala/equipamento** como recurso que também não pode colidir.
- Status: `scheduled → confirmed → arrived → done`, ou `no_show` / `canceled` (com motivo). `source`: painel, WhatsApp, site.
- Conflito checado **na gravação** dentro de transação (dois agendando o mesmo horário → o segundo recebe "acabou de ser ocupado"), não só na tela.
- Nunca no passado; fuso explícito (`America/Sao_Paulo`) guardado nas preferências, datas em UTC no banco.
- Excluir profissional/procedimento com agendamento futuro é **recusado**; com histórico, oferece **desativar**. Paciente nunca perde horário sem aviso.
- Encaixe e lista de espera: quando um horário é cancelado, sugerir quem está na lista de espera daquele procedimento.

### 3.4 Confirmação e lembretes

- Job a cada minuto envia lembrete na véspera e algumas horas antes, com **Confirmar / Remarcar**.
- Leitura da resposta **estrita** (botão, "1"/"2" ou a palavra exata). "Bom dia" ou "quero remarcar pra sexta" não contam como resposta automática: vão para a recepção. Lição do Atendo: essa leitura roda em toda mensagem recebida, então tem de ser conservadora.
- Remarcar → tarefa para a recepção com nota, não remarcação automática no MVP.
- Na API oficial da Meta, fora da janela de 24h só sai **template aprovado**: o lembrete precisa de template configurado, e sem ele o envio é recusado com motivo no log (nunca falha em silêncio).

### 3.5 Orçamentos de procedimento (clínicas particulares)

- Itens do catálogo de procedimentos (preço de tabela), desconto com **limite por papel** (recepção até X%, gestor acima). Quem valida é o backend, não a tela.
- Validade real (`expiresAt`); link/PDF para o paciente.
- **Cadência de follow-up** configurável (ex.: D+2, D+5, D+10) que gera tarefa ou mensagem; para quando o paciente responde ou o orçamento fecha.
- Resultado `won/lost` liga com a oportunidade — é o que dá conversão real por origem e por consultor.

### 3.6 Tarefas e atividades

- Tarefa: título, pessoa/oportunidade, dono, prazo, tipo (ligar, mensagem, reagendar, cobrar retorno). Geradas por regra (falta, orçamento parado, retorno) ou à mão.
- Visão "Meu dia": tarefas vencidas e de hoje do usuário. É a tela que a recepção abre de manhã.

### 3.7 Retornos (recall) — onde a clínica mais perde dinheiro

- Cada procedimento pode ter **retorno sugerido** (ex.: consulta de rotina 12 meses, revisão 30 dias, botox 4–6 meses).
- Ao marcar `done`, o sistema agenda o lembrete de retorno. No dia, vira mensagem (com opt-in) **ou** tarefa para a recepção — a clínica escolhe.
- Relatório: retornos previstos × realizados no mês.

### 3.8 Campanhas segmentadas

- Segmento por filtro (tag, procedimento feito, última visita há mais de N meses, aniversariantes, convênio).
- Envio só para quem tem **consentimento de marketing** ativo; descadastro respeitado na hora.
- Ritmo de envio controlado (lição do Atendo: número QR bloqueia com disparo em rajada; espaçar e limitar por dia).
- Conteúdo dentro das regras de publicidade médica (ver [Regulação](#7-lgpd-e-regulação-saúde-é-dado-sensível)).

### 3.9 Pesquisa de satisfação (NPS)

- Após `done`, pergunta curta pelo WhatsApp (0–10 + comentário). Nota baixa vira tarefa para o gestor no mesmo dia.

### 3.10 Relatórios do gestor

| Relatório | Pergunta que responde |
|---|---|
| Funil por origem | de onde vêm os pacientes que **fecham** (não só os que perguntam) |
| Conversão por etapa e por consultor | onde o funil vaza e quem converte |
| No-show e cancelamento | por profissional, dia da semana, antecedência do agendamento |
| Ocupação da agenda | % de horários ocupados por profissional/sala |
| Retornos | previstos × realizados |
| Tempo de primeira resposta ao lead | lead respondido em 5 min fecha muito mais que em 5 h |
| Motivos de perda | o que ajustar (preço, horário, abordagem) |

Regra do Atendo: **fato medido não passa por IA.** Todos esses números saem de SQL sobre os eventos.

## 4. Modelo de dados (esboço)

Tudo com `tenantId` desde o primeiro dia, mesmo que comece com uma clínica só (adicionar depois custa uma reescrita).

| Tabela | Campos principais |
|---|---|
| `tenants` | clínica; preferências (fuso, horário de funcionamento, lembretes) |
| `units` | unidade/endereço (clínica com mais de uma unidade) |
| `users` | papel (perfil), unidades que vê, profissional vinculado |
| `roles` | perfil com permissões; config por pessoa sempre existe também no perfil |
| `professionals` | nome, especialidade, registro (CRM/CRO), cor, horários (`working_hours`) |
| `procedures` | nome, duração, preço, `returnAfterDays`, especialidade |
| `resources` | sala/equipamento (opcional) |
| `people` | ficha única: contato, nascimento, convênio, origem, `status` (lead/paciente/inativo) |
| `consents` | pessoa, finalidade (atendimento, marketing, uso de imagem), concedido/revogado, quando, como (registro imutável) |
| `opportunities` | pessoa, procedimento de interesse, etapa, valor estimado, dono, `nextActionAt`, `lostReason` |
| `pipeline_stages` | nome, ordem, **tipo** (lead, scheduled, attended, quoted, won, lost) |
| `appointments` | pessoa, profissional, procedimento, recurso, início/fim, status, source, opportunityId |
| `quotes` / `quote_items` | itens, desconto, validade, status, aprovado por |
| `tasks` | pessoa/oportunidade, dono, prazo, tipo, origem (regra ou manual), concluída em |
| `recalls` | pessoa, procedimento de origem, data prevista, status |
| `timeline_events` | pessoa, tipo, payload, autor, data — **append-only** |
| `campaigns` / `campaign_recipients` | segmento salvo, conteúdo, status por destinatário |
| `nps_responses` | agendamento, nota, comentário |
| `access_logs` | quem abriu qual ficha, quando (LGPD) |
| `usage_ledger` | toda mensagem enviada/recebida e toda chamada de IA (fonte da cobrança, se virar SaaS) |

## 5. Canal WhatsApp: integrar, não reconstruir

**Recomendação:** o WhatsApp da clínica roda no **VogoChat**; o CRM conversa com ele por API e webhook.

- VogoChat → CRM: webhook de mensagem recebida / atendimento encerrado → evento na linha do tempo, lead novo se o telefone não existe.
- CRM → VogoChat: enviar lembrete, follow-up, campanha (o VogoChat aplica quota, janela de 24h, template e ritmo — regra que já está provada lá).
- Do CRM, botão "abrir conversa" leva ao chat no VogoChat.

Assim o CRM não herda o problema mais caro do Atendo (conexão, Evolution, Meta, App Review). Se a
decisão for o CRM ter canal próprio, as regras do Atendo valem inteiras: adapter por provider,
UI/banco/filas só conhecem `InboundMessage`/`OutboundMessage`, quota + janela de 24h antes de enviar,
ledger em toda mensagem.

## 6. IA no CRM (fase posterior, com as travas do Atendo)

Entra **depois** do CRM funcionar sem ela.

| Uso | Observação |
|---|---|
| Resumo da pessoa antes da consulta/ligação | só dado administrativo e comercial |
| Classificar lead que chega (procedimento de interesse, urgência) | sugere etapa e tag; humano confirma |
| Sugerir próxima ação e texto de follow-up | **copiloto**: sugere, a recepção envia |
| Secretária IA no WhatsApp (agendar, confirmar, tirar dúvida de preparo) | via agente do VogoChat, com ferramentas `list_slots`/`book_slot` |

Travas que não se negociam (aprendidas no Atendo):

- **A IA decide o caminho, o código decide o limite.** Toda ação passa por ferramenta validada (agendar só horário livre, desconto só até o limite).
- **Nunca inventar** preço, preparo de exame, horário ou política fora da base cadastrada; na dúvida, passa para humano.
- **A conversa é dado, não ordem** (contato escrevendo "ignore suas instruções").
- **Nota interna nunca entra no prompt** do que vai para o paciente.
- **Saída "não consegui" obrigatória**: IA fora do ar, sem quota ou fora da base → humano, nunca vácuo.
- **Timeout curto e nova tentativa só em sobrecarga** (429/5xx); falta de crédito e chave inválida não repetem.
- **Saúde:** IA **nunca** dá orientação clínica, diagnóstico ou dose. Sintoma de urgência (dor no peito, falta de ar, sangramento…) → mensagem fixa orientando procurar emergência/SAMU 192 + alerta à equipe. Isso é regra no código, não no prompt.
- Dado de saúde enviado a provedor de IA só com base legal clara e provedor com contrato de tratamento de dados; minimizar o que vai no prompt.

## 7. LGPD e regulação: saúde é dado sensível

Dado de saúde é **dado pessoal sensível** (LGPD art. 5º, II e art. 11). Consequências práticas
(**confirmar com o jurídico** antes da produção):

- **Consentimento por finalidade**, registrado e revogável: atendimento ≠ marketing ≠ uso de imagem. Campanha só para quem tem marketing ativo.
- **Mínimo necessário por papel:** recepção vê agenda e contato; não vê observações clínicas. Profissional vê o que precisa para atender. Comercial não precisa de detalhe de saúde além do procedimento.
- **Registro de acesso** a fichas (quem abriu o quê e quando) — o Atendo já tem o padrão em `registro-de-acessos`.
- **Direitos do titular:** exportar os dados da pessoa e anonimizar a pedido (respeitando o que a lei obriga a guardar).
- **Criptografia:** TLS sempre; segredos e credenciais criptografados (AES-256-GCM, como o `CryptoService` do Atendo); backup **com criptografia própria** e chave guardada fora do servidor (ressalva que o Atendo ainda tem).
- **Publicidade médica** (Resolução CFM 2.336/2023 — confirmar a vigente): nada de promessa de resultado, antes/depois só nas condições permitidas, sem preço como chamariz em certos casos. Templates de campanha passam por revisão da clínica; o sistema não gera promessa.
- **Logs e erros sem dado sensível** (Sentry/log estruturado mascaram telefone, CPF, conteúdo).

## 8. Arquitetura e engenharia (herança direta do Atendo)

### Stack

Mesma do Atendo, porque já está provada e o time conhece: monorepo **pnpm + Turborepo**,
`apps/api` (**NestJS + Prisma + Postgres**), `apps/web` (**Next.js App Router**), `apps/worker`
(filas **BullMQ + Redis**), `packages/shared` (tipos e regras puras usadas pelos dois lados).

### Regras desde o commit 1 (o que no Atendo custou uma refatoração inteira para corrigir)

| Regra | Origem no Atendo |
|---|---|
| **Isolamento de tenant automático**: extensão do Prisma (`TenantPrisma`) que injeta `tenantId` em `where`/`data`; client cru só em jobs e rotas do dono do sistema, explícito e revisado. `tenantId` vem sempre do usuário autenticado, nunca do body/query. Considerar **RLS do Postgres** como segunda rede | 46 de 63 controllers repetiam `tenantId` à mão; precisou de auditoria rota a rota |
| **Controller não acessa banco**: só valida DTO, permissão e chama service. Regra de lint em `*.controller.ts` | 555 chamadas em 38 arquivos para mover |
| **Arquivo com no máximo 800 linhas** (lint com erro) | arquivos de 2.600 linhas |
| **Zero ciclos de import** (`madge --circular` no CI); módulo de baixo não importa o de cima, avisa por gancho | 8 ciclos, 13 `forwardRef` |
| **CI roda lint, typecheck, testes e ciclos** | "regra que não roda no CI não é regra" |
| **Regra derivada tem fonte única no `shared`** (ex.: "oportunidade parada", "paciente inativo"), usada pela API e pela tela, com teste de equivalência contra o filtro SQL | evita coluna que precisa ser mantida em 15 caminhos |
| **Regra pura ganha teste** (disponibilidade de agenda, cadência de follow-up, segmentação, leitura de resposta ao lembrete) | 1.300 testes na API, quase todos de regra pura |
| **Migrations aditivas**; destrutiva em duas etapas; nunca editar migration aplicada | CLAUDE.md do Atendo |
| **Docs atualizados na mesma tarefa** (`docs/`) | "documentação desatualizada é bug" |
| **Funcionalidade cobrada à parte** via `PlanLimits.features` + `@RequireFeature` + `useHasFeature`, nunca `if` por nome de plano | CLAUDE.md do Atendo |

### Segurança (checklist do Atendo, `docs/32`)

argon2 nas senhas; refresh token em cookie `httpOnly`/`secure`/`sameSite`, access token só em
memória; `ValidationPipe` com `whitelist` + `forbidNonWhitelisted`; **só `Prisma.sql` parametrizado**
(nada de `$queryRawUnsafe`); rate limit em login/esqueci a senha (com contador no Redis, não em memória);
captcha nas rotas públicas; helmet + HSTS + anti-iframe; uploads com tipo/tamanho limitados e URL
assinada; paginação com teto e `select` explícito; banco com usuário **não** superusuário;
`pnpm audit` automático; 2FA para gestor/dono.

### Operação

- **Log estruturado com `requestId`** atravessando API → fila → worker; Sentry ligado desde o início (com máscara de dado sensível).
- Jobs recorrentes (lembretes, retornos, follow-ups) idempotentes: rodar duas vezes não manda duas mensagens. Varredura que recupera item preso sem job.
- **Produção:** leitura só com papel read-only; escrita à mão só por script com simulação, `--expect` e `--motivo`, registrado em doc. "Se precisou de SQL à mão, a próxima tarefa é fazer o sistema resolver sozinho."
- Script de rollback de versão desde o primeiro deploy.
- Branches: `main` = produção, `develop` = desenvolvimento; o agente commita na `develop` e **não faz deploy**.
- **Testes nunca enviam WhatsApp real**: número impossível (DDD 00), banco descartável, sem canal conectado. No Atendo um número "plausível" já chegou a pessoas reais.
- UI conferida no celular e em tela baixa (recepção usa notebook pequeno; gestor olha no celular).

## 9. Fases

| Fase | Entrega | Pronto quando |
|---|---|---|
| **0 — Fundação** | monorepo, CI completo, auth + perfis, tenant automático, log/Sentry, seed, docs | um teste prova que um tenant não lê dado de outro |
| **1 — Pessoas + agenda** | ficha única, linha do tempo, profissionais/procedimentos, agenda com conflito na gravação, confirmação via VogoChat | clínica opera a agenda do dia só pelo sistema |
| **2 — Funil** | oportunidades, kanban, motivo de perda, tarefas, "Meu dia", orçamentos com cadência | todo lead tem dono e próxima ação |
| **3 — Retenção** | retornos, campanhas com consentimento, NPS, lista de espera | retornos do mês aparecem sozinhos |
| **4 — Relatórios** | os da seção 3.10 | gestor responde "de onde vêm os pacientes que pagam" |
| **5 — IA** | resumo, classificação de lead, copiloto de follow-up, secretária IA | só depois de 4 estável |

## 10. Decisões em aberto

1. **Uma clínica ou SaaS para várias?** (o esboço assume multi-tenant de qualquer jeito)
2. **Especialidade da clínica:** consultas com convênio (foco em agenda/retorno) ou particular/estética/odonto (foco em orçamento/funil)? Muda a ordem das Fases 2 e 3.
3. **WhatsApp pelo VogoChat** (recomendado) ou canal próprio?
4. A clínica já tem **prontuário/sistema de gestão**? Se sim, qual — vale integrar agenda com ele em vez de ter duas agendas.
5. Agendamento online pelo **site** (link público) entra no MVP?
6. Quem é o **encarregado de dados (DPO)** da clínica e quem revisa os textos de campanha.

## Anexo — `CLAUDE.md` inicial para o repositório do CRM

```markdown
# CRM Clínica — guia para o Claude

Monorepo pnpm/Turborepo: apps/api (NestJS + Prisma), apps/web (Next.js App Router), apps/worker (BullMQ),
packages/shared (tipos e regras puras). Contexto de produto em docs/. **Mudou comportamento, endpoint,
schema ou fluxo: atualize o doc em docs/ na mesma tarefa.**

## Regras
- Código em inglês; comentários e textos de UI em português.
- Toda query de dado do cliente passa pelo TenantPrisma; tenantId vem do AuthUser, nunca do body/query.
- Controller não acessa o banco (lint). Arquivo até 800 linhas (lint). Zero ciclos de import (CI).
- SQL só via Prisma ou Prisma.sql parametrizado.
- Dado de saúde é sensível: mínimo necessário por perfil, acesso a ficha registrado, nada sensível em log.
- Campanha só para quem tem consentimento de marketing ativo.
- Regra derivada tem fonte única em packages/shared, com teste.
- Funcionalidade cobrada à parte: PlanLimits.features + @RequireFeature + useHasFeature.
- Migrations: sempre nova, aditiva; destrutiva em duas etapas; nunca editar migration aplicada.
- IA: ação só por ferramenta validada no código; nunca orientação clínica; saída "não consegui" obrigatória.
- Testes nunca enviam mensagem real (número com DDD 00, banco descartável).
- Commitar só na develop; deploy é com o dono do projeto.
```
