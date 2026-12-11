import { describe, expect, it, vi } from 'vitest';
import type { AiAgentConfig, AgentFile } from '@atendo/shared';
import { agentSystemParts, parseAgentReply, type AgentCatalog } from '../src/modules/ai/agent-prompt';
import { cleanFiles } from '../src/modules/ai/ai-agents';
import { aiText } from '../src/modules/ai/prompts';
import { chatMessages } from '../src/modules/ai/ai.types';
import { AiService } from '../src/modules/ai/ai.service';

const catalog: AgentCatalog = { departments: [], tags: [], closeReasons: [], customFields: [] };
const video: AgentFile = { id: 'f1', kind: 'video', mediaKey: 'media/t1/cachoeira.mp4', mediaName: 'cachoeira.mp4', description: 'vídeo da cachoeira da pousada; enviar quando perguntarem da cachoeira', caption: 'Nossa cachoeira 🌊' };
const foto: AgentFile = { id: 'f2', kind: 'image', mediaKey: 'media/t1/quarto.jpg', description: 'foto do quarto casal' };
const agent: AiAgentConfig = {
  name: 'Ana', persona: 'Você é a Ana.', tone: 'friendly', rules: '', knowledge: 'Diária R$ 400.',
  stages: [{ id: 'inicio', name: 'Atendimento', goal: 'Atenda.', transitions: [], tools: [] }],
  targets: {}, maxReplies: 20, isActive: true, files: [video, foto],
};
const stage = agent.stages[0];

describe('arquivos do agente: prompt', () => {
  it('a lista vai no prefixo estável (cache) e a ferramenta na parte da etapa', () => {
    const p = agentSystemParts({ agent, stage, businessName: 'Pousada', catalog });
    expect(p.stable).toContain('ARQUIVOS QUE VOCÊ PODE ENVIAR');
    expect(p.stable).toContain('id f1 | vídeo "cachoeira.mp4" | vídeo da cachoeira da pousada; enviar quando perguntarem da cachoeira');
    expect(p.variable).toContain('- send_file:');
  });
  it('agente sem arquivo: nada de lista nem ferramenta', () => {
    const p = agentSystemParts({ agent: { ...agent, files: [] }, stage, businessName: 'Pousada', catalog });
    expect(p.stable).not.toContain('ARQUIVOS QUE VOCÊ PODE ENVIAR');
    expect(p.variable).not.toContain('send_file');
  });
});

describe('arquivos do agente: o código confere o pedido da IA', () => {
  const parse = (actions: unknown[]) => parseAgentReply(JSON.stringify({ reply: 'Olha o vídeo:', actions }), { agent, stage, catalog })!;
  it('arquivo cadastrado: vale em qualquer etapa, sem liberar ferramenta', () => {
    expect(parse([{ tool: 'send_file', fileId: 'f1' }]).actions).toEqual([{ tool: 'send_file', fileId: 'f1', name: 'cachoeira.mp4' }]);
  });
  it('arquivo que não existe é recusado; repetido sai uma vez', () => {
    const t = parse([{ tool: 'send_file', fileId: 'xx' }, { tool: 'send_file', fileId: 'f2' }, { tool: 'send_file', fileId: 'f2' }]);
    expect(t.actions).toEqual([{ tool: 'send_file', fileId: 'f2', name: 'foto do quarto casal' }]);
    expect(t.rejected[0]).toContain('"xx" não existe');
  });
  it('envio vem antes de chamar o atendente', () => {
    const t = parse([{ tool: 'handoff', reason: 'quer reservar' }, { tool: 'send_file', fileId: 'f1' }]);
    expect(t.actions.map((a) => a.tool)).toEqual(['send_file', 'handoff']);
  });
});

describe('arquivos do agente: ao salvar', () => {
  it('só chave do próprio tenant, formato conhecido e com descrição', () => {
    const out = cleanFiles('t1', [
      video,
      { ...foto, mediaKey: 'media/OUTRO/quarto.jpg' },
      { ...foto, id: 'f3', description: '   ' },
      { ...foto, id: 'f4', kind: 'exe' },
      { id: 'f5', kind: 'audio', mediaKey: 'media/t1/a.ogg', description: 'boas-vindas', caption: 'não vai' },
    ]);
    expect(out.map((f) => f.id)).toEqual(['f1', 'f5']);
    expect(out[1].caption).toBeUndefined();
  });
});

describe('a IA vê fotos e arquivos no histórico', () => {
  it('arquivo enviado pela equipe aparece (senão a IA reenvia)', () => {
    expect(aiText({ direction: 'out', text: 'Nossa cachoeira', type: 'video' })).toBe('[a equipe enviou um vídeo] Nossa cachoeira');
  });
  it('foto do cliente: com a descrição da IA quando lida', () => {
    expect(aiText({ direction: 'in', text: null, type: 'image', transcript: null })).toBe('[o cliente mandou uma foto]');
    expect(aiText({ direction: 'in', text: 'tem esse?', type: 'image', transcript: 'caixa de Dipirona 500 mg' })).toBe('[o cliente mandou uma foto (o que aparece: caixa de Dipirona 500 mg)] tem esse?');
  });
});

describe('leitura de foto: fornecedores', () => {
  it('formato Chat Completions leva a foto como data URL', () => {
    const m = chatMessages('sys', [{ role: 'user', content: 'Descreva', images: [{ mimeType: 'image/jpeg', data: 'QUJD' }] }]);
    expect(m[1]).toEqual({ role: 'user', content: [{ type: 'text', text: 'Descreva' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } }] });
    expect(chatMessages('sys', [{ role: 'user', content: 'oi' }])[1]).toEqual({ role: 'user', content: 'oi' });
  });
});

describe('leitura de foto: AiService', () => {
  function make(opts: { on?: boolean; feature?: boolean; mime?: string } = {}) {
    const prisma = {
      tenant: { findUnique: vi.fn().mockResolvedValue({ aiAutoTranscribe: false, aiReadImages: opts.on ?? true }) },
      message: {
        findUnique: vi.fn().mockResolvedValue({ mediaUrl: 'media/t1/foto.jpg' }),
        findFirst: vi.fn().mockResolvedValue({ type: 'image', mediaUrl: 'media/t1/foto.jpg', mediaMime: opts.mime ?? 'image/jpeg', transcript: null }),
        update: vi.fn(),
      },
    };
    const usage = { limits: vi.fn().mockResolvedValue({ limits: { features: opts.feature === false ? [] : ['ai_vision'] }, status: 'active' }) };
    const storage = { get: vi.fn().mockResolvedValue({ data: Buffer.from('ABC'), mimeType: 'image/jpeg' }) };
    const redis = { set: vi.fn().mockResolvedValue('OK'), del: vi.fn().mockResolvedValue(1) };
    const svc = new AiService(prisma as any, {} as any, {} as any, usage as any, {} as any, {} as any, storage as any, redis as any);
    const run = vi.spyOn(svc, 'run').mockResolvedValue('Caixa de Dipirona 500 mg, 10 comprimidos.');
    return { svc, run, prisma };
  }
  const img = (id: string, direction = 'in') => ({ id, type: 'image', transcript: null, internal: false, direction });

  it('descreve só fotos do cliente, as 2 mais recentes, e guarda o texto', async () => {
    const { svc, run, prisma } = make();
    const r = await svc.autoTranscribe('t1', 'c1', [img('i1'), img('i2'), img('eq', 'out'), img('i3')]);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[0][0]).toMatchObject({ kind: 'vision' });
    expect(run.mock.calls[0][0].messages[0].images).toEqual([{ mimeType: 'image/jpeg', data: Buffer.from('ABC').toString('base64') }]);
    expect([...r.keys()]).toEqual(['i2', 'i3']);
    expect(prisma.message.update).toHaveBeenCalledWith({ where: { id: 'i2' }, data: { transcript: 'Caixa de Dipirona 500 mg, 10 comprimidos.' } });
  });
  it('desligada na empresa ou fora do plano: não lê nem cobra', async () => {
    for (const o of [{ on: false }, { feature: false }]) {
      const { svc, run } = make(o);
      expect((await svc.autoTranscribe('t1', 'c1', [img('i1')])).size).toBe(0);
      expect(run).not.toHaveBeenCalled();
    }
  });
  it('formato que o modelo não lê: não chama a IA', async () => {
    const { svc, run } = make({ mime: 'image/heic' });
    await svc.autoTranscribe('t1', 'c1', [img('i1')]);
    expect(run).not.toHaveBeenCalled();
  });
});
