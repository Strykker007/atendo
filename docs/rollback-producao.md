# Rollback rápido da produção

Volta a **aplicação** (api, worker, web, site) para as imagens que estavam no ar antes do deploy,
**sem build**: uns 30 segundos. Criado em 02/12/2026 para a subida da refatoração
([plano-arquitetura.md](plano-arquitetura.md)) junto com as features da develop.

Script: `scripts/prod/rollback.sh` (`snapshot` / `restore` / `status`).

## Como funciona

- O deploy (`scripts/deploy.sh`) constrói as imagens no servidor e sobrescreve `atendo/api:latest`,
  `atendo/web:latest` e `atendo/site:latest` (api e worker usam a mesma imagem).
- `snapshot`, rodado **antes** do deploy, dá às imagens no ar a etiqueta `:rollback` (e `:v<versão>`)
  e anota a versão em `~/.atendo-rollback` no servidor. Fica fora de `~/atendo`, porque o rsync do
  deploy apaga o que não está no repositório.
- `restore` devolve `:rollback` para `:latest`, volta o `APP_VERSION` e recria só
  `api worker web site` com `--no-deps --no-build`. Postgres, Redis e Evolution não são tocados.

## O banco não volta, e não precisa

As migrations são só aditivas (regra do CLAUDE.md), então o código anterior funciona com o banco
novo. Na subida de 02/12 entram duas migrations aditivas: `close_event_note` (coluna opcional) e
`quick_reply_fields` (colunas com padrão e uma tabela nova). Isso foi testado num banco descartável:
com o banco já nas migrations novas, a imagem antiga roda `prisma migrate deploy` ao subir e responde
"No pending migrations to apply". Ela sobe normalmente e ignora as colunas que não conhece.

**Não serve** se o deploy tiver migration destrutiva (remover/renomear coluna, `NOT NULL` novo sem
padrão). Nesse caso, o plano de volta é o da própria migration (CLAUDE.md → Migrations).

## Roteiro da subida

```bash
# 1. guardar o que está no ar
bash scripts/prod/rollback.sh snapshot
# 2. publicar normalmente (pasta atendo-release, na main)
bash scripts/deploy.sh ubuntu@163.176.200.252 grande
# 3. testar (abaixo); se começar a falhar muita coisa:
bash scripts/prod/rollback.sh restore
```

Depois de um `restore`, a produção roda a versão anterior, mas a `main`, a tag e o código em
`~/atendo` continuam na versão nova. Corrija na develop e publique de novo; o próximo deploy
reconstrói tudo. Antes desse novo deploy, rode `snapshot` outra vez: ele guarda a versão
restaurada, que é a boa.

## O que olhar logo depois de subir

Primeiros 10 minutos, na ordem:

1. `docker compose ps`: api-1/2 `healthy`, worker de pé. Logs sem `"level":"error"` em sequência.
2. Mensagem **chegando** num número de teste e **saindo** dele (enviar pelo painel).
3. Fluxo com Pergunta respondida; boas-vindas.
4. Abrir conversa, assumir, transferir, encerrar com resultado.
5. Relatório de visão geral abrindo.

A lista completa por área está em [plano-arquitetura.md](plano-arquitetura.md#como-validar-a-refatoração-branch-refactorarquitetura).

**Gatilho para voltar:** mensagem não chega ou não sai, a API reiniciando em loop, ou erro 500 em
tela principal (conversas, chat) que não se resolve com recarregar. Problema pontual numa tela
secundária não justifica: corrija e publique.
