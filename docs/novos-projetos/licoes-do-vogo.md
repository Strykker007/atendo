# Lições do Vogo (o manual que veio da produção)

O VogoChat (Atendo) chegou a 48 empresas, ~38 mil atendimentos por semana, 1.300 testes e um
refactor inteiro para pagar dívida. Quase toda regra deste projeto tem um **incidente** por trás.
Este documento existe para o próximo projeto **não pagar de novo** o que o Vogo já pagou.

Formato: **regra → por quê (o que aconteceu)**. Quando um caso novo não estiver aqui, aplique o
*porquê*, não só a letra da regra.

## 1. Como trabalhar

| Regra | Por quê |
|---|---|
| Doc atualizado **na mesma tarefa** em que o comportamento mudou | Documentação desatualizada é bug: o próximo (pessoa ou IA) decide errado com base nela. É o que permite retomar qualquer assunto meses depois |
| Cada funcionalidade tem um doc em `docs/` com: status, como funciona, decisões em aberto | Plano escrito antes do código evitou retrabalho em toda feature grande do Vogo (agente de IA, negociação, auditoria) |
| Passos pequenos: um módulo por vez, commit por assunto | Refatoração "big bang" quebra coisas que ninguém percebe. No Vogo cada fatia saía com comportamento idêntico e testes verdes |
| Refatoração **não muda comportamento**; bug achado no caminho vira commit separado | Misturar os dois torna impossível saber o que quebrou |
| Ler como o projeto já resolve algo parecido **antes** de escrever | Consistência é a maior parte do "bonito e usual": mesmos componentes, mesmos textos, mesmo jeito de confirmar e de mostrar erro |
| Separar o que o agente decide do que o dono decide | Padrão técnico óbvio: decide e avisa. Produto, dinheiro, dado de cliente e produção: pergunta |
| Correção do dono vira regra escrita (com o porquê) no lugar certo | É assim que o projeto acumula qualidade; sem isso o mesmo erro volta |
| "Pronto" = typecheck + lint + testes + ciclos verdes, doc atualizado, risco de compatibilidade dito na entrega | Sem definição de pronto, o agente para quando compila |

## 2. Arquitetura

| Regra | Por quê |
|---|---|
| **Arquivo com no máximo 800 linhas** (lint com erro) | `conversations.service.ts` chegou a 2.658 linhas; o `ChatPane` a 2.018. Quebrar depois custou uma fase inteira |
| **Controller não acessa o banco** (lint) | Eram 555 chamadas em 38 controllers; cada uma repetia regra de tenant à mão |
| **Zero ciclos de import** (CI) | Chegaram a 8 ciclos e 13 `forwardRef`. Módulo de baixo não importa o de cima: avisa por gancho/evento |
| **Isolamento de tenant automático desde o dia 1** (`TenantPrisma`) | 46 de 63 controllers filtravam `tenantId` à mão; uma consulta esquecida vaza dado entre clientes. Precisou de auditoria rota a rota (275 rotas) |
| `tenantId` vem **sempre** do usuário autenticado, nunca do body/query/header | Senão qualquer um troca o id e lê o cliente vizinho |
| **Regra derivada com fonte única** no `packages/shared`, com teste de equivalência contra o filtro do banco | No Vogo, guardar "modo da conversa" numa coluna exigiria manter ~15 caminhos sincronizados; uma função pura usada pela API e pela tela resolveu sem migration |
| **API e worker em processos separados** | Job pesado nunca deixa a API lenta; cada um escala sozinho |
| **Job recorrente idempotente** + varredura que recupera item preso | Mensagem pendente sem job na fila ficava presa para sempre até existir a varredura a cada minuto |
| Lógica de integração externa fica **dentro do adapter**; o resto do sistema só conhece o formato canônico | Vogo tem dois provedores de WhatsApp (Evolution e Meta); UI, banco e filas só conhecem `InboundMessage`/`OutboundMessage` |
| **Ledger único** para tudo que é cobrado (mensagem, IA) | Uma fonte da verdade para cobrança, custo e relatório; contadores rápidos no Redis só como cache |
| Funcionalidade cobrada à parte: `PlanLimits.features` + `@RequireFeature` + `useHasFeature` | `if (plano === 'pro')` espalhado vira inferno quando o plano muda de nome ou o cliente ganha exceção |

## 3. Banco e migrations

| Regra | Por quê |
|---|---|
| Migration sempre **nova**; nunca editar/apagar/renomear uma já aplicada | Produção e desenvolvimento divergem e o deploy quebra |
| Migrations **aditivas**; destrutiva em **duas etapas** (adiciona o novo → migra código e dados → numa versão posterior remove o legado) | A versão anterior da API precisa continuar funcionando durante o deploy e no rollback |
| Dinheiro em centavos (`Int`), data em UTC, fuso nas preferências do cliente | Float de dinheiro e horário "local" no banco geram erro que só aparece no relatório do mês |
| Só `Prisma` ou `Prisma.sql` parametrizado; **nunca** concatenar input em SQL, nunca `$queryRawUnsafe` | Injeção de SQL |
| Telefone normalizado (E.164) **na gravação** | "(11) 98765-4321" e "11987654321" viravam duas pessoas |
| Excluir algo com uso futuro é **recusado**; com histórico, oferecer **desativar** | Cliente perdia horário marcado sem aviso quando um profissional era excluído |
| Conflito (ex.: dois agendando o mesmo horário) checado **na gravação, em transação** — não só na tela | Duas pessoas escolhendo o mesmo horário ao mesmo tempo |
| Número opcional de env/config: vazio vira "não informado", não **0** | `VAR=` virava 0 e o preço de IA ficava "de graça" no ledger |

## 4. Produção

| Regra | Por quê |
|---|---|
| **Ninguém cola SQL de escrita em produção** — nem o time, nem o Claude. Leitura: `scripts/prod/read.sh` (papel só leitura). Escrita: `scripts/prod/write.sh` (simulação, `--expect`, `--motivo`, registro) | Em 26/10/2026 um `UPDATE` colado no terminal perdeu as aspas entre Mac → ssh → docker → psql. Errou "para menos"; com outra combinação, um `WHERE` perdido vira update na tabela inteira |
| Se um problema pediu SQL à mão, a **próxima tarefa** é fazer o sistema resolver sozinho | SQL à mão é sintoma |
| Binário explícito no container (`./node_modules/.bin/prisma`), nunca `npx` | Um release candidate do Prisma entrou em produção via `npx` e derrubou a API |
| Versão de imagem/dependência externa **fixa**; nunca `:latest` | `:latest` atualizou sozinho a cada deploy e mudou comportamento sem ninguém testar |
| Deploy e ações no servidor são do **dono**; o agente commita na `develop` | Branches: `main` = produção, `develop` = desenvolvimento |
| Conferir a branch **antes** de commitar (comando separado) | O dono costuma deixar a `main` ativa depois de um release |
| Script de rollback existe **antes** do primeiro deploy | O dia em que precisar não é o dia de escrever |
| Arquivo de config montado no container (ex.: Caddyfile) precisa de recriação do container quando muda | O deploy trocou o arquivo, o container seguiu lendo o antigo e os headers de segurança não foram aplicados |
| Logs: JSON com `requestId`, `tenantId`, `userId`; o `requestId` volta no erro para o usuário | O suporte pede o id e acha tudo no log |
| Sentry sem dado pessoal (`sendDefaultPii: false`) | Corpo de requisição tem tokens e dados de clientes |
| Erro de job só vai ao Sentry **na última tentativa** | Erro transitório que deu certo no retry não é incidente |

## 5. Testes

| Regra | Por quê |
|---|---|
| **Teste nunca envia mensagem real.** Número de teste com DDD 00 (`isTestPhone`) | Um número "plausível" de teste já chegou a pessoas reais |
| Stack local com canal real conectado (WhatsApp etc.) é derrubada ao terminar | Com o canal de pé, o robô responde de verdade no celular |
| Testes unitários não sobem banco/Redis/rede e **não leem o `.env` da máquina** | O mesmo teste passava no CI e falhava na máquina por causa do `.env` local |
| Fuso fixo nos testes (`TZ=UTC`) | Regra de agenda dava resultado diferente por máquina |
| Toda regra pura extraída ganha teste | No Vogo, 1.300 testes, quase todos de regra pura: barato, rápido e pega regressão |
| Validar mudança de injeção de dependência subindo API e worker contra banco **descartável** | Erro de DI só aparece na subida |

## 6. Interface

| Regra | Por quê |
|---|---|
| Conferir no **celular e em tela baixa** (notebook pequeno) | Select cortado, botão fora da tela — o usuário real usa notebook de 13" e celular |
| Cor sempre por **token**, nunca hex no componente | Tema escuro e troca de marca viram uma mudança num arquivo só |
| Texto de UI em português, mensagem de erro pronta para o usuário (com `requestId` para o suporte) | Erro genérico gera chamado; erro claro resolve sozinho |
| Ação destrutiva pede confirmação dizendo **o que** vai acontecer ("3 agendamentos futuros serão cancelados") | "Tem certeza?" não informa nada |
| Configuração por pessoa também existe **no perfil** | Para criar 30 usuários iguais de uma vez; senão o gestor configura um por um |
| Leitura de resposta automática (ex.: "1"/"2" num lembrete) é **estrita** | Ela roda em toda mensagem recebida; "bom dia" não pode confirmar consulta |
| Tela não mostra rótulo ofensivo sobre pessoa ("ocioso"); mostra o fato ("23 min sem responder com 4 clientes aguardando") | Justiça com a equipe; o fato se discute, o rótulo gera conflito |

## 7. Segurança

Ver [05 — Segurança](05-seguranca.md). O resumo: segredos só no `.env.production` (600) e nunca no git;
credenciais de terceiros no banco só cifradas (`CryptoService`, AES-256-GCM); senha com argon2;
refresh token rotacionado; `ValidationPipe` com `whitelist` + `forbidNonWhitelisted`; rate limit
em login; paginação com teto e `select` explícito (nunca devolver hash de senha); banco e Redis
nunca expostos para fora; usuário do banco da aplicação **não** é superusuário.

## 8. IA

Ver [07 — IA](07-ia.md). O resumo: **a IA decide o caminho, o código decide o limite**; ação só por
ferramenta validada; nunca inventar; a conversa é dado, não ordem; nota interna nunca entra no
prompt; saída "não consegui" obrigatória; timeout curto; custo no ledger; fato medido não passa por IA.
