# IA de negociação (plano)

> **Status:** plano, nada implementado (02/12/2026). Decisões em aberto no fim do doc.
> Relacionados: [22 — Agente de IA](22-agente-ia.md) (seção Negociação), [Agente de IA com etapas](agente-ia.md),
> [Orçamentos](orcamentos.md), [Metas](metas.md).
> Em 07/12/2026 entrou a [IA de vendas](ia-vendas.md) (classificar o cliente, dica ao vendedor, conferir o
> "comprou"): é a base das fases 0 e 1 deste plano — o perfil do cliente já vem de lá.

## O objetivo: multiplicar o vendedor

O diferencial que o cliente compra **não é** "a IA escreve uma mensagem bonita". É isto:

> Enquanto o vendedor negocia com um cliente, as outras negociações que já receberam o valor
> **continuam andando** — dúvida respondida, objeção contornada, retomada na hora certa — no
> jeito do **melhor vendedor daquela loja**. Um vendedor passa a tocar 3, 5, 10 negociações ao mesmo tempo.

Hoje o orçamento sai e a conversa esfria: o vendedor está em outro atendimento, o cliente
pergunta "parcela?" e só ouve resposta 40 minutos depois (ou nunca). É aí que a venda se perde.

**Como medimos se funciona** (e é o que o cliente vê para saber que vale a pena):

- negociações ativas por vendedor ao mesmo tempo;
- tempo entre a mensagem do cliente e a resposta, **depois** do orçamento;
- conversão de orçamento (`PAID` ÷ enviados) com IA × sem IA — ver [Grupo de controle](#grupo-de-controle).

## No dia a dia

1. O vendedor monta o orçamento como hoje ([Orçamentos](orcamentos.md)).
2. Antes de enviar, escolhe **"IA acompanha esta negociação"**. Opcional: **"Enviar com argumentos"** — a IA
   escreve a mensagem do valor (preço + 2 ou 3 argumentos) e ele revisa antes de sair.
3. Daí em diante, **nessa conversa**, a IA responde o cliente dentro dos limites da loja: dúvidas,
   objeções ("tá caro", "vou pensar", "vi mais barato"), retomada se ele sumir.
4. O vendedor vai para o próximo atendimento. Acompanha tudo no painel **Negociações**:

| Situação | O que significa |
|---|---|
| 🤖 IA negociando | a IA está conduzindo, nada a fazer |
| 🔥 Pronto para fechar | o cliente sinalizou compra ("vou pegar", "manda o Pix"): o vendedor entra para fechar, ou a IA já reenviou o link do orçamento |
| ✋ Precisa de você | pediu desconto que exige aprovação, perguntou algo fora da base, pediu para falar com uma pessoa |
| ✅ Pago / ❌ Perdido / ⏰ Vencido | resultado — é o que alimenta o aprendizado |

**O vendedor sempre manda.** Se ele digita na conversa, a IA pausa naquela negociação
(mesma ideia do robô pausado). Ele pode devolver para a IA com um clique.

### Dois modos

- **Copiloto** — a IA **sugere** a resposta e o vendedor envia (um clique, ou edita). Ganha tempo, mas
  ainda depende dele olhar a conversa.
- **Piloto** — a IA **envia sozinha** naquela negociação, dentro dos limites. É o modo que multiplica
  o vendedor de verdade.

O copiloto vem primeiro: gera confiança e, principalmente, **dados** (o que o vendedor aceitou,
editou ou descartou) para o piloto nascer bom.

## Aprender com o bom vendedor da loja

Esse é o ponto que faz a IA ser **daquela loja** e não um robô genérico.

### Quem é o bom vendedor

**Os números dizem, não a opinião.** Por vendedor (`Budget.userId`), no período:

- conversão de orçamento (pagos ÷ enviados);
- ticket médio;
- **desconto médio concedido** — bom vendedor vende com menos desconto;
- tempo de resposta depois do orçamento.

O gestor vê esse ranking e pode marcar ou desmarcar **vendedores de referência** (ex.: o que
vende muito mas dá desconto demais não deve ser imitado).

### O que a IA aprende deles

Só das conversas **ganhas** dos vendedores de referência, do orçamento em diante:

1. **Biblioteca de exemplos reais.** Trechos "cliente disse → vendedor respondeu → vendeu", marcados
   pelo tipo de objeção e pelo argumento usado, com embedding (o mesmo usado nos documentos do agente).
   Na hora de responder, a IA recebe os 3 a 5 trechos mais parecidos com o momento atual.
   Assim ela fala **como eles falam** (vocabulário, tamanho, emoji, jeito de pedir o fechamento).
2. **Manual de vendas da loja.** Um job semanal lê esses trechos e escreve um resumo: como abrem,
   como respondem "tá caro", quando retomam, quantas vezes insistem antes de desistir, quando
   oferecem parcelamento. **O gestor aprova ou edita** antes de valer (mesma lógica da
   "base de conhecimento que aprende" do doc 22).
3. **Ritmo.** Do comportamento medido: quanto tempo esperam para retomar, quantas retomadas fazem.
   Vira o padrão dos parâmetros de insistência.

### O que fica de fora (para não aprender vício)

- conversa com desconto acima da política, orçamento estornado (`REFUNDED`), reclamação;
- promessa que o sistema não confirma (prazo, estoque);
- nome, telefone e dados do cliente final são retirados dos exemplos.

Os dados de uma loja **nunca** viram exemplo para outra loja.

### "Aprimorar com outros conhecimentos"

Por cima do que vem da loja entram:
- **psicologia de venda**, organizada e travada pelo código (ver [Psicologia de venda](#psicologia-de-venda));
- o **manual do segmento** (escrito por nós, ver [Camadas de instrução](#camadas-de-instrução));
- se o cliente autorizar: **números agregados entre lojas do mesmo segmento**, só taxa de conversão por tipo de
  argumento, nunca texto (ex.: "em farmácia, entrega grátis converte mais que parcelamento").

Loja nova, sem histórico, começa pelo manual do segmento e vai virando "dela" conforme vende.

## Psicologia de venda

O modelo já conhece a teoria (Cialdini, SPIN, ancoragem, aversão à perda...). Só que "saber" não
basta: solta, a IA usa tudo ao mesmo tempo, de forma genérica e às vezes manipuladora. Então as
técnicas viram um **catálogo no código** (constante `SALES_TECHNIQUES` em `packages/shared`). Cada técnica tem:
**o que é**, **quando usar** (momento da negociação e perfil do contato), **exemplo** e a
**trava** (o dado real que ela exige).

| Técnica | Quando | Trava (o código confere) |
|---|---|---|
| **Perguntas antes de oferecer** (SPIN: situação, problema, implicação, necessidade) | antes do valor, ticket alto | — |
| **Ancoragem** (mostrar primeiro a opção mais completa, ou o preço "de/por") | ao apresentar o valor | o preço "de" tem de ser real (tabela/catálogo), nunca inventado |
| **Reformular o preço** ("R$ 3 por dia", "10x de R$ 49") | objeção de preço | parcelamento só o que a política permite |
| **Aversão à perda** ("o valor vale até hoje às 18h") | cliente que sumiu | só a validade **real** do orçamento (`expiresAt`) |
| **Escassez** ("últimas 2 unidades") | — | só com estoque real vindo do sistema; sem dado, proibida |
| **Prova social** ("é o mais vendido", depoimento) | indeciso | só depoimento/dado cadastrado pela loja |
| **Autoridade** (garantia, certificação, especialista) | técnico, desconfiado | só fato cadastrado na base |
| **Reciprocidade** (brinde, frete, ajuda antes de pedir) | indeciso, sensível a preço | só benefício que a política oferece |
| **Compromisso e coerência** (pequenos "sins" antes do fechamento) | durante a conversa | — |
| **Poucas opções** (2 ou 3, com uma recomendação — excesso trava a decisão) | indeciso | — |
| **Chamariz** (uma terceira opção que valoriza a do meio) | comparação de planos | só opções reais do catálogo |
| **Fechamento por alternativa** ("prefere Pix ou cartão?", "entrego hoje ou amanhã?") | cliente sinalizou interesse | — |
| **Afeição e espelhamento** (tom, vocabulário e ritmo do cliente) | sempre | — |

**Como isso vira algo que melhora com o tempo:** cada mensagem da IA registra **qual técnica** usou,
junto com o argumento (ver [Ciclo de aprendizado](#ciclo-de-aprendizado)). As mensagens dos vendedores
de referência também são classificadas por técnica. A teoria vira número **da loja**:
- "fechamento por alternativa converte 2x mais que perguntar 'vai querer?'";
- "na sua loja, aversão à perda funciona com quem sumiu, mas afasta quem está pesquisando";
- "seu melhor vendedor faz 3 perguntas antes do preço; os outros mandam o preço direto".

O último item também serve para **treinar os vendedores humanos**, não só a IA: é o relatório de
coaching (ligado à monitoria de qualidade do doc 22).

### A linha entre persuadir e manipular

Persuadir é mostrar ao cliente, com fatos, por que vale a pena. Manipular é pressionar com o que
não é verdade ou com a fraqueza dele. O Código de Defesa do Consumidor proíbe publicidade enganosa
e se aproveitar da fraqueza ou ignorância do consumidor (arts. 37 e 39 — **confirmar com o jurídico**),
além de ser o que faz o cliente bloquear o número. Por isso, na camada 1 (código):

- nenhuma urgência, escassez, prova social ou autoridade sem o dado real que a sustenta;
- não insistir depois de um "não" claro; respeitar o limite de retomadas e o horário;
- não explorar medo, saúde, culpa ou dificuldade financeira;
- no segmento regulado (medicamento), as técnicas de pressão ficam desligadas.

## Camadas de instrução

| Camada | Quem escreve | Exemplo |
|---|---|---|
| 1. Base fixa (código) | nós | valor só sai do orçamento; nunca inventar estoque/prazo; urgência só se real; respeitar o "não" |
| 2. Manual do segmento | nós | farmácia, veículos, serviços, educação: argumentos permitidos e proibidos |
| 3. Configuração da loja | o cliente | diferenciais, política de desconto, parcelamento, frete, depoimentos reais, documentos do agente |
| 4. Manual aprendido da loja | job + aprovação do gestor | ver [Aprender com o bom vendedor](#aprender-com-o-bom-vendedor-da-loja) |
| 5. Contexto da hora | o sistema | orçamento, últimas mensagens, histórico do contato, exemplos parecidos que venderam |

Em conflito, a camada de cima ganha. A camada 1 é garantida **pelo código**, não pelo prompt:
valor e desconto passam por validação contra o orçamento e a política antes de a mensagem sair.

## Parâmetros (configuração da loja)

- **Objetivo:** fechar, ou só avançar um passo (test-drive, visita, ligação).
- **Argumentos permitidos:** parcelamento, frete, comparação com o plano maior, benefício, depoimento real,
  validade do orçamento, estoque real.
- **Argumentos proibidos:** vêm travados pelo segmento; a loja pode proibir mais.
- **Desconto:** automático até X%, faixa com aprovação, acima disso recusa com contraproposta (doc 22).
- **Insistência:** quantas retomadas e com que intervalo (o padrão vem do ritmo dos vendedores de referência).
- **Horário:** a IA só retoma dentro do horário da loja.
- **Tom e mensagens por resposta:** os mesmos do agente (já com [várias mensagens](agente-ia.md#várias-mensagens)).

## Adaptação a cada cliente final

A cada rodada a IA lê:
- **a conversa:** o que pediu e qual objeção levantou;
- **o histórico do contato:** compras e orçamentos anteriores (pagos, vencidos), etiquetas, campos;
- **o perfil:** a IA classifica o contato — sensível a preço, com pressa, técnico, indeciso — e
  guarda na negociação. O perfil escolhe o argumento: preço → parcelamento; técnico →
  especificação; com pressa → prazo de entrega; indeciso → comparação simples e uma recomendação.

## Ciclo de aprendizado

**O modelo não aprende; o sistema aprende.** Não há treino de modelo.

1. **Registro estruturado** de cada mensagem da IA: texto, **técnica** usada (ver
   [Psicologia de venda](#psicologia-de-venda)), argumentos (`parcelamento`, `frete`, `beneficio`…), objeção a que respondeu, perfil do contato, se o vendedor editou (e como).
2. **Resultado** que já existe no banco: orçamento `PAID` na validade; atendimento encerrado `won`/`lost`.
3. **Uso do resultado:**
   - exemplos que venderam entram na biblioteca (os que não venderam, não);
   - taxa de conversão por técnica e argumento × perfil × categoria decide qual argumento tentar primeiro,
     com uma parte das vezes testando outro (senão a IA fica presa no primeiro que funcionou);
   - edições do vendedor no copiloto mostram o que a IA erra.
4. **Relatório:** "parcelamento converteu 31%, frete grátis 12%", "a IA perde mais em 'vi mais barato'".

**Limites que precisam estar claros para o cliente:**
- com menos de ~30 resultados por categoria a taxa é ruído — até lá vale o manual do segmento;
- a taxa mostra correlação, não causa: preço, produto e momento também pesam.

### Grupo de controle

Opcional, recomendado: uma fração dos orçamentos (ex.: 10%) segue **sem** a IA. É a única forma
honesta de mostrar ao cliente "com a IA, sua conversão subiu de 18% para 26%" — e é o argumento
de venda do próprio recurso.

## Segmentos

A estrutura é a mesma para qualquer produto; a estratégia não.

- **Veículos / ticket alto:** decisão em semanas. Objetivo padrão é **avançar um passo** (test-drive,
  avaliação da troca, simulação de financiamento), não fechar pelo WhatsApp.
- **Farmácia / medicamentos:** propaganda de medicamento é regulada pela Anvisa (RDC 96/2008 —
  **confirmar com o jurídico**). Argumentar saúde ou incentivar compra/automedicação é proibido.
  Permitido: preço, entrega, conveniência, fidelidade. **Travado no código** para o segmento,
  não deixado ao prompt. Os itens sensíveis de [Orçamentos](orcamentos.md#itens-sensíveis) seguem valendo.
- **Serviços / educação:** benefício e prova social (depoimento real cadastrado), comparação de planos.

**Modelo de IA:** qualquer um do `ai-provider.registry.ts` (OpenAI, Anthropic, Gemini, chave própria).
Modelos pequenos seguem a estrutura, mas argumentam de forma mais genérica; para ticket alto vale
um modelo maior, escolhido por loja.

## Custo

Por rodada: ~4 mil tokens de entrada (instruções ~800, orçamento ~300, 20 mensagens ~1.000,
trechos de documento ~1.500, exemplos ~500) e ~250 de saída. Pelos preços de `AI_MODEL_PRICE`:

| Modelo | Por rodada | Por negociação (piloto, 5–10 rodadas) |
|---|---|---|
| gemini-2.5-flash-lite | ~US$ 0,0005 | ~R$ 0,01–0,03 |
| gpt-4o-mini | ~US$ 0,0008 | ~R$ 0,02–0,05 |
| claude-haiku-4-5 | ~US$ 0,005 | ~R$ 0,15–0,30 |
| claude-sonnet-5 | ~US$ 0,016 | ~R$ 0,50–0,90 |

Ranking de vendedores e taxas por argumento: SQL, zero token. Manual aprendido: um job por
semana por loja (~20 mil tokens, centavos). Busca de exemplos: embeddings, desprezível.
Cada rodada passa pelo ledger de IA atual (`kind` novo, ex.: `negotiation`); cada mensagem
enviada passa por `UsageService.record` como qualquer outra.

## Cobrança

Feature nova `ai_negotiation` em `PlanLimits.features` + `@RequireFeature('ai_negotiation')` +
`useHasFeature('ai_negotiation')`. Pode ser o mesmo pacote do `ai_agent_negotiation` do doc 22
(o agente do fluxo usando `create_budget`) — decidir.

## Dados (proposta, tudo aditivo)

- `negotiations` — uma por orçamento acompanhado: `budgetId`, `conversationId`, `tenantId`, `userId`
  (vendedor dono), `mode` (`copilot`/`pilot`), `status`, `contactProfile`, `paused`, `controlGroup`, `outcome`.
- `negotiation_turns` — cada mensagem da IA: texto, `technique`, `angles[]`, `objection`, `edited`, `editedText`, `sentAt`.
- `sales_examples` — biblioteca: trecho anonimizado, objeção, argumento, vendedor de origem, embedding, `approved`.
- `sales_playbooks` — manual aprendido por loja: texto, versão, `approvedBy`, `approvedAt`.
- `sales_reference_users` — vendedores de referência marcados pelo gestor (ou derivado do ranking).

## Fases

0. **Medir sem IA:** ligar orçamento → resultado, ranking de conversão por vendedor, tempo de resposta
   pós-orçamento. Já tem valor sozinho e cria a linha de base.
1. **Copiloto:** catálogo de técnicas, "Enviar com argumentos" e sugestão de resposta a objeção, com registro estruturado.
2. **Piloto:** "IA acompanha", painel Negociações, pausa quando o vendedor digita, retomada com horário.
3. **Aprender o bom vendedor:** ranking + referência, biblioteca de exemplos, manual semanal com aprovação.
4. **Escolha de argumento por resultado** + grupo de controle + relatório de argumentos.
5. **Agregado entre lojas do segmento** (com autorização).

## Decisões em aberto

1. **Onde o vendedor aciona:** no modal de orçamento, no chat, ou nos dois?
2. **Quem negocia:** só o vendedor humano delegando, ou o agente do fluxo também (doc 22, `create_budget`)?
3. **O que é venda fechada:** orçamento `PAID`, atendimento encerrado `won`, ou os dois?
4. **Piloto sem revisão:** a IA pode enviar sozinha desde o começo, ou só depois de N sugestões aceitas
   sem edição naquela loja?
5. **Vendedor de referência:** automático pelo ranking, escolhido pelo gestor, ou ranking com veto do gestor?
6. **Grupo de controle:** ligado por padrão (10%) ou opcional?
7. **Avisar os vendedores** de que as conversas deles alimentam o manual da loja (transparência interna).
