# 01 — Produto: Sales Coach

> **Status:** esboço de 02/12/2026, nada implementado. Produto **separado** do VogoChat (banco e
> VM próprios), que se conecta a ele (e depois a outras fontes) para ler as conversas de venda.
> As [decisões em aberto](#11-decisões-em-aberto) vêm antes da Fase 1.
> O Atendo ganhou em 07/12/2026 a sua versão, voltada a farmácia e varejo: [IA de vendas](../ia-vendas.md).
> O Sales Coach continua sendo o produto genérico.

## 1. O que é

Um agente de IA que faz duas coisas com as conversas de venda pelo WhatsApp:

1. **Participa ao vivo:** lê cada mensagem e diz ao vendedor, na hora, **onde está a venda** —
   "esse cliente está pronto para fechar", "essa negociação está esfriando", "ele levantou objeção
   de preço: pergunte com o que está comparando antes de dar desconto".
2. **Treina o vendedor:** depois da conversa, avalia o que funcionou e o que faltou, mostrando o trecho
   exato; toda semana dá **um** ponto a melhorar, com exemplo de quem fez bem; e faz o vendedor
   praticar com um cliente simulado.

O vendedor continua sendo quem fala com o cliente. **O coach nunca envia mensagem ao cliente final.**

### Por que existe espaço

O mercado (Gong, Chorus, Hyperbound, Balto) é centrado em **ligação**, em inglês e em equipes B2B grandes.
O vendedor brasileiro de pequena e média empresa vende pelo **WhatsApp**, com áudio, em conversa
assíncrona, tocando várias negociações ao mesmo tempo. Ali a venda se perde por **timing**: o cliente
pergunta "aceita Pix?" e só recebe resposta 40 minutos depois. Um sinal na hora certa vale mais que
um relatório no fim do mês.

## 2. Quem usa e onde

| Quem | Onde | O que faz |
|---|---|---|
| **Vendedor** | **app mobile** (principal) | recebe o alerta da venda quente, vê o resumo da negociação e a sugestão, treina com o cliente simulado, recebe o cartão da semana |
| **Gestor** | **web** (principal) + app | painel ao vivo das negociações (quentes, em risco, paradas), equipe por habilidade, aprova cartões, prepara 1:1, configura a rubrica |
| **Dono do negócio** | web | resultado: conversão antes × depois, onde o time perde venda |

O app do vendedor é **mobile de verdade** (docs/04-web-e-mobile.md): notificação que abre direto
a negociação, cartão com uma ação, gesto para "já resolvi / não se aplica", treino no fone (voz, numa fase posterior).

## 3. Funcionalidades

### 3.1 Tempo real: intenção de venda

Para cada conversa comercial ativa, o coach mantém um **estado da negociação** atualizado a cada mensagem:

| Campo | Exemplo |
|---|---|
| **Estágio** | curioso → pesquisando → comparando → decidido → pronto para fechar · ou esfriando / perdido |
| **Intenção** | 0–100, com o motivo ("pediu forma de pagamento", "perguntou prazo de entrega") |
| **Sinais de compra** | pediu preço, pediu Pix/link, perguntou prazo/estoque, disse "vou querer", mandou dados para entrega |
| **Objeções** | preço, confiança, prazo, "vou pensar", "vi mais barato", precisa consultar alguém |
| **Risco** | cliente esperando resposta há X min com sinal de compra; vendedor sem retomar há X horas; tom irritado |
| **Próxima melhor ação** | "responda agora: ele perguntou Pix", "pergunte com o que está comparando", "retome hoje às 18h com a validade do orçamento" |

**Alertas** (push no app do vendedor; painel ao vivo do gestor):

| Alerta | Quando | Para |
|---|---|---|
| 🔥 **Pronto para fechar** | sinal forte de compra e a última mensagem é do cliente | vendedor (push) |
| ⏰ **Cliente esperando** | sinal de compra + sem resposta há N min (padrão 5) | vendedor; gestor se passar de 2N |
| 🧊 **Esfriando** | negociação com valor enviado, cliente sumiu além do ritmo normal da loja | vendedor (sugere retomada) |
| 🛑 **Objeção sem tratamento** | objeção respondida com desconto de cara, ou ignorada | vendedor (dica curta) |
| 😠 **Risco de perder** | tom negativo, reclamação, "desisto" | gestor |

Regras que tornam o tempo real útil e não irritante:

- **Fato medido sem IA**: "esperando há 8 min" é cálculo, não modelo. A IA só lê o texto (intenção, objeção, tom).
- **Espera o cliente terminar**: mensagens em sequência (texto + áudio + "?") são analisadas juntas depois de alguns segundos de silêncio.
- **Latência alvo**: < 5 s da mensagem ao alerta.
- **Fadiga de alerta controlada**: máximo de pushes por vendedor por hora, só acima de um limiar de confiança, sem repetir o mesmo alerta na mesma conversa. Alerta ignorado ou marcado "não se aplica" vira dado de calibração.
- **Áudio**: transcrito na hora só nas conversas quentes (custo); as demais, em lote para a análise pós-conversa.

### 3.2 Raio-X da negociação (pós-conversa)

Quando a negociação termina (fechou, perdeu ou ficou parada), a conversa é avaliada pela **rubrica**:

| Etapa | Critério | Medido por |
|---|---|---|
| Velocidade | respondeu o lead rápido; respondeu rápido depois do valor | SQL |
| Abertura | apresentou-se, chamou pelo nome, tom adequado | IA |
| Descoberta | fez perguntas de necessidade **antes** do preço | IA |
| Valor | ligou o benefício ao que o cliente disse | IA |
| Objeção | investigou antes de responder; não cedeu desconto de primeira | IA + SQL |
| Fechamento | pediu o fechamento ("Pix ou cartão?") | IA |
| Follow-up | retomou quem sumiu, no ritmo da loja | SQL |
| Postura | sem promessa que não pode cumprir, sem pressão indevida | IA |

Cada nota cita a mensagem; o sistema **confere** a citação. "Não se aplica" é resposta válida. A rubrica tem versão.

### 3.3 Cartão semanal de coaching

Segunda de manhã, no app: **1** ponto forte, **1** ponto a melhorar (o de maior impacto × mais frequente),
o trecho do próprio vendedor, o trecho de quem fez bem na mesma loja, e uma micro-meta medível
("esta semana, faça 2 perguntas antes de mandar o preço"). Na semana seguinte o cartão diz se a meta foi cumprida.
No começo o **gestor aprova** antes de enviar.

### 3.4 Treino com cliente simulado (roleplay)

No app, o vendedor escolhe (ou recebe) um cenário: a IA vira um cliente com uma **objeção real daquela loja**
e um produto do catálogo. Ao final, nota pela **mesma rubrica** das conversas reais e uma dica.
"Treino da semana": a objeção em que o time mais perde. Onboarding de vendedor novo: trilha de cenários
com nota mínima antes de atender cliente de verdade.

### 3.5 Painel do gestor

Ao vivo: negociações por estágio, quentes agora, em risco, paradas. Semana/mês: conversão por vendedor,
matriz vendedor × habilidade, objeções que mais derrubam venda, preparação de 1:1 (evolução + 3 conversas para revisar juntos).

### 3.6 Aprender com o melhor vendedor da loja

O ranking (conversão, desconto médio, tempo de resposta) aponta os vendedores de referência; o gestor
pode vetar. As conversas **ganhas** deles viram a biblioteca de exemplos (anonimizada) e o manual de vendas
da loja, aprovado pelo gestor. É o que faz o coach falar "o jeito daqui", não um manual genérico.
Dado de uma loja **nunca** vira exemplo para outra.

## 4. De onde vêm as conversas (conectores)

O coach **não é** um provedor de WhatsApp. Ele recebe as conversas de quem já atende:

| Conector | Como | Fase |
|---|---|---|
| **VogoChat** | webhook por mensagem (entrada e saída, com vendedor, conversa, contato, mídia) + resultado do atendimento/orçamento. **Exige uma integração nova no VogoChat** (webhook de saída por empresa, com assinatura HMAC) | 1 |
| API oficial do WhatsApp (Meta) | o cliente aponta o webhook do app dele para o coach (ou repassa) | posterior |
| Outras plataformas / CRM | adapter por plataforma | posterior |

Cada conector é um **adapter** que traduz para o formato canônico (`CoachMessage`, `CoachConversation`,
`CoachOutcome`) — o resto do sistema não sabe de onde veio.

## 5. Como funciona por dentro

```
Conector (webhook) ──▶ API: valida assinatura, grava a mensagem, enfileira
                                     │
                    ┌────────────────┴─────────────────┐
                    ▼                                  ▼
        fila coach-realtime                   fila coach-review (pós-conversa, lote)
        (por conversa, com espera              transcreve áudios → avalia pela rubrica →
         de silêncio de alguns s)              confere citações → grava → agrega semana
                    │
        sinais medidos (SQL/Redis)  +  classificador rápido (modelo pequeno,
        saída estruturada: estágio, intenção, sinais, objeção, tom, próxima ação)
                    │
        regras de alerta (limiar, fadiga, repetição) ──▶ push (app) + painel ao vivo (web)
                    │
        resultado final da negociação ──▶ calibração (o "pronto para fechar" fechou mesmo?)
```

Decisões de base:

- **Estado da negociação** guardado no banco (histórico) e no Redis (o atual, para resposta rápida).
- Tempo real no web por **Socket.IO** com adapter Redis (padrão do Vogo, docs/02-arquitetura.md › Tempo real); no mobile, **push** (`expo-notifications`) + atualização ao abrir.
- **Custo**: só conversas marcadas como comerciais (regra por loja: número, etiqueta, ou orçamento enviado); modelo pequeno no tempo real; modelo maior só no cartão semanal; cache de prompt nas instruções fixas; pós-conversa em lote. Tudo no ledger, com teto por cliente.

## 6. Princípios

1. **O coach nunca fala com o cliente final.** Sugere ao vendedor; quem envia é o vendedor.
2. **Fato medido não passa por IA.**
3. **Toda crítica traz prova conferida.** Sem prova, descartada.
4. **Desenvolvimento, não punição.** O vendedor vê os próprios cartões e pode responder; nota só com amostra mínima; texto descreve o fato, nunca rótulo.
5. **Um foco por vez.**
6. **Exemplo da própria loja**, anonimizado; nunca entre lojas.
7. **Persuadir, não manipular.** Nada de urgência falsa, escassez inventada, pressão sobre fraqueza do cliente (CDC arts. 37 e 39 — confirmar com o jurídico). Em segmento regulado (saúde, medicamento), técnicas de pressão desligadas.
8. **Provar que funciona**: conversão por vendedor antes × depois, com grupo de comparação.
9. **Calibrar antes de confiar**: alerta e nota medidos contra o resultado real e contra a avaliação do gestor; critério que não acerta fica só interno.

## 7. Privacidade (LGPD)

O coach guarda cópia de conversas de terceiros (os clientes do nosso cliente). O nosso cliente é o
**controlador**; nós somos **operador**. Por isso:

- contrato com o cliente prevendo o tratamento e a finalidade (coaching e análise de vendas);
- **retenção** definida (ex.: texto bruto apagado após N dias; ficam só os resultados da análise e os trechos anonimizados aprovados);
- vendedores **avisados** de que as conversas deles são analisadas (transparência interna);
- dado enviado ao provedor de IA: o mínimo, sem identificadores do cliente final quando possível.

## 8. Modelo de dados (esboço)

| Tabela | Conteúdo |
|---|---|
| `connectors` | tenant, tipo (vogochat…), credenciais **cifradas**, segredo do webhook, status |
| `sellers` | vendedor (vínculo com o usuário do app e com o id dele na fonte) |
| `conversations` | espelho: fonte, id externo, contato (hash + nome), vendedor, `isCommercial`, `stage`, `intentScore`, `lastCustomerAt`, `lastSellerAt`, resultado |
| `messages` | espelho: direção, autor, texto, tipo, transcrição, `sentAt` (com retenção) |
| `intent_snapshots` | estado da negociação a cada análise: estágio, intenção, sinais, objeção, tom, próxima ação, modelo, custo |
| `alerts` | tipo, conversa, vendedor, enviado em, aberto em, feedback ("não se aplica"), resultado depois |
| `push_tokens` | aparelho do usuário para notificação |
| `rubrics` | versão, critérios (JSON) |
| `reviews` / `review_findings` | avaliação pós-conversa e cada ponto com trecho conferido |
| `skill_snapshots` | vendedor × semana × habilidade |
| `coaching_cards` | foco, exemplos, micro-meta, status (`draft → approved → delivered`), resposta do vendedor |
| `practice_personas` / `practice_sessions` | treino com cliente simulado e a nota |
| `sales_examples` / `sales_playbooks` | biblioteca anonimizada e manual da loja (aprovado) |
| `usage_ledger` | toda chamada de IA, transcrição e push com custo |

## 9. Fases

| Fase | Entrega | Pronto quando |
|---|---|---|
| **0 — Fundação** | docs/plano-fase-0.md (auth, tenant, permissões, web + app) | vendedor e gestor entram no web e no app |
| **1 — Conector e sinais sem IA** | webhook no VogoChat + conector aqui; espelho de conversas; sinais medidos (esperando resposta, parada, tempo de resposta); painel ao vivo do gestor | gestor vê as negociações do dia em tempo real |
| **2 — Intenção ao vivo** | classificador (estágio, intenção, objeção, próxima ação); alertas com fadiga controlada; push no app; calibração contra resultado | 1 cliente piloto, alerta "pronto para fechar" com precisão medida |
| **3 — Raio-X** | rubrica v1, avaliação pós-conversa em lote, citação conferida, visível ao gestor; calibração com o gestor | concordância IA × gestor acima do limiar |
| **4 — Coaching** | cartão semanal com aprovação; treino com cliente simulado no app; trilha de onboarding | vendedores treinando sem o gestor mandar |
| **5 — Prova de impacto** | antes × depois, grupo de comparação, relatório para o cliente | número de conversão que vende o produto |
| **6 — Ampliar** | voz (treino falado, ligações), API oficial e outros conectores, manual aprendido do melhor vendedor | — |

## 10. Como medir

- Precisão dos alertas: dos "pronto para fechar", quantos fecharam; dos "esfriando", quantos se perderam sem retomada.
- Tempo de resposta do vendedor a cliente com sinal de compra (antes × depois).
- Conversão por vendedor (antes × depois, com grupo de comparação).
- Uso: alertas abertos, treinos feitos, cartões lidos e respondidos.

## 11. Decisões em aberto

1. **Integração no VogoChat**: webhook de saída por empresa (proposto) — quem implementa e quando?
2. **Quais conversas são comerciais**: por número, etiqueta, orçamento enviado, ou classificação automática?
3. **O vendedor vê a própria nota** ou só o cartão com foco e exemplos?
4. **Aprovação do gestor** sempre, ou só até a calibração liberar?
5. **Limite de alertas** por vendedor (padrão proposto: 6 por hora) e o tempo de "cliente esperando" (5 min).
6. **Retenção** do texto bruto das conversas (proposto: 90 dias).
7. **Preço**: por vendedor/mês (padrão do mercado) ou por conversa analisada?
8. **Cliente piloto** para as Fases 1 e 2.
