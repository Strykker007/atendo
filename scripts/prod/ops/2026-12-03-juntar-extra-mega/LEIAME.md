# Junção Extra Popular (matriz) + Farmácia Mega Popular (filial) — 03/12/2026

| | Cliente | Admin | Números |
|---|---|---|---|
| fica (matriz) | Extra Popular `f2a85acb-ec1d-4277-bb42-a31bdda56595` | extrapopular.admje@gmail.com | Wpp loja |
| entra (filial) | Farmácia Mega Popular `c2c84ecf-1cb2-4213-ba8d-c7b20025b0aa` | farmaciamegapopular.adm@gmail.com | Cel 9135, Cel 7677, Fixo 0602, Fixo 5585 |

Modelo usado: [empresas e unidades](../../../../docs/empresas.md). Um cliente só, com as unidades
**Farmácia Extra Popular** (matriz) e **Farmácia Mega Popular** (filial, CNPJ 61.178.462/0001-98);
cada número na sua unidade.

## O que o roteiro faz (`juntar.sql`, uma transação)

1. Cria as duas unidades e põe cada número na sua.
2. O quadro de horário da Mega vira "Horário Mega Popular", ligado aos 4 números dela. A Extra
   continua sem quadro (sempre aberta), como hoje.
3. Perfis da Mega viram perfis próprios com as mesmas permissões ("Gerente (Mega)"…). Fluxos e
   pastas de respostas rápidas com o mesmo nome de um da Extra ganham " (Mega)".
4. Os 9 motivos de encerramento iguais: o histórico da Mega passa a usar o da Extra.
5. Contatos com o mesmo telefone nos dois (Ana Paula e Matheus): as conversas da Mega passam para a
   ficha da Extra.
6. Move **todo o resto** (conversas, mensagens, contatos, equipe, fluxos, etiquetas, vendas,
   agenda telefônica, sessões, auditoria…) para a Extra.
7. Equipe: cada pessoa (menos os admins) fica vinculada à sua loja, e vê só as conversas dela, como
   hoje. Para liberar alguém para as duas: Configurações → Equipe → editar → Empresas.
8. Renomeia o cliente antigo para "Farmácia Mega Popular (incorporada à Extra Popular em 03/12/2026)".
9. Confere: o total de linhas de cada uma das 72 tabelas é o mesmo de antes; só sobra na Mega o que
   está listado abaixo; nenhuma conversa aponta para contato, número ou motivo de outro cliente.
   Se algo não bate, **desfaz tudo**.

**Nada é apagado.** Fica no cliente antigo, intacto:
- cobrança e configuração única por cliente: assinatura Asaas (`sub_0mrtgxm0d6w5po3y`), faturas,
  cobrança de ativação, plano personalizado, contadores de uso, configurações gerais (inclusive as
  boas-vindas da Mega);
- o que colidiria com algo igual da Extra: 9 motivos de encerramento repetidos (sem uso depois do
  passo 4), as 2 fichas de contato repetidas (vazias depois do passo 5), 1 contato ignorado repetido
  e o chat de suporte da Mega (com as mensagens dele).

## Ordem

1. **Deploy da versão com `{{empresa}}` por unidade** (commit da develop) antes da junção.
2. Simulação (roda tudo e desfaz, mostra a tabela antes → depois):
   `bash scripts/prod/ops/2026-12-03-juntar-extra-mega/juntar.sh`
3. À noite, fora do expediente:
   `bash scripts/prod/ops/2026-12-03-juntar-extra-mega/juntar.sh --apply`
   Pede para digitar JUNTAR e faz **backup completo** do banco (`~/backups/antes-juntar-extra-mega-*.dump`,
   12 GB de banco; leva alguns minutos) antes de gravar.
4. Depois:
   - **Boas-vindas**: as da Extra passam a valer para os números da Mega (boas-vindas são do
     cliente, não do número). Trocar "Farmácia Extra Popular" por `{{empresa}}`:
     *Seja bem-vindo(a) à {{empresa}}!* Cada número diz o nome da sua unidade.
   - Equipe da Mega: sair e entrar de novo no painel (o login guarda o cliente antigo até renovar).
   - Conferir no painel da Extra: seletor de unidade no menu, 5 números, conversas da Mega.

## Pendente: cobrança

A Extra está no Starter II sem gateway; a Mega paga o Starter R$ 557 pelo Asaas. O Starter II
permite 1 número: os 5 continuam funcionando (o limite só vale para cadastrar número novo), mas
plano, valor e o que fazer com a assinatura da Mega no Asaas são decisão à parte. O roteiro não mexe
em cobrança.

## Voltar atrás

Antes de qualquer uso: `pg_restore` do backup num banco à parte e copiar de volta só as linhas dos
dois clientes. Depois que as equipes trabalharem no cliente junto, as linhas novas já nascem na
Extra. Não há volta automática.

## Depois: separar por unidade (04/12)

A cliente quis só a gestão junta: cada loja vendo o que era dela. `./separar.sh` (simula) e
`./separar.sh --apply` marcam a unidade de origem (conferida no backup) em pastas de respostas
rápidas, fluxos e na chave Pix, devolvem as boas-vindas da Mega (ligada; a da Extra segue
desligada), e tiram o sufixo " (Mega)" dos nomes. Precisa do deploy com as
migrations `20270306000000_quick_reply_folder_company`, `20270307000000_flow_company` e `20270308000000_welcome_by_company` antes.

