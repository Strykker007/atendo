# Novos projetos (a partir da base do VogoChat)

| Projeto | Repositório | Documento de produto |
|---|---|---|
| CRM para clínica médica | `~/Projetos/clinica-crm` | [crm-clinica.md](crm-clinica.md) (briefing original) · no repo: `docs/01-produto.md` |
| Sales Coach (tempo real + treino) | `~/Projetos/sales-coach` | [sales-coach.md](sales-coach.md) · no repo: `docs/01-produto.md` |

Cada repositório é independente (banco e VM próprios na Oracle Cloud) e nasceu da mesma base:
API NestJS + Prisma + BullMQ igual à do Vogo, web Next.js, app Expo com UX própria, `shared` e
`api-client` comuns, CI, observabilidade e docs para o agente.

[Lições do Vogo](licoes-do-vogo.md) é o manual genérico (regra → incidente que a originou) usado
nos dois; vale para qualquer projeto novo. A versão viva de cada projeto fica no próprio repositório.

**Dependência do Atendo:** o Sales Coach (Fase 1) e o CRM (lembretes/conversas) precisam de um
**webhook de saída por empresa** no VogoChat (mensagens e resultado de atendimento, com assinatura HMAC).
