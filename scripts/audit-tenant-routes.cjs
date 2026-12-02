/**
 * Auditoria de isolamento: rotas com parâmetro de URL (`:id`…). Segue a chamada do controller até o
 * método do service e verifica se a PRIMEIRA consulta Prisma que usa o parâmetro filtra por tenantId.
 * Heurística (texto), para triagem — cada achado é revisado à mão.
 */
const ts = require('typescript');
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '../apps/api/src');
const files = [];
(function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (p.endsWith('.ts')) files.push(p); } })(root);
// índice: Classe.metodo -> {texto, params}
const methods = new Map();
for (const f of files) {
  const sf = ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true);
  sf.forEachChild((n) => {
    if (!ts.isClassDeclaration(n) || !n.name) return;
    for (const m of n.members) if (ts.isMethodDeclaration(m) && m.name && m.body) {
      methods.set(`${n.name.text}.${m.name.getText(sf)}`, { file: f, text: m.body.getText(sf), params: m.parameters.map((p) => p.name.getText(sf)), sf, node: m });
    }
  });
}
const out = [];
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  if (!src.includes('@Controller(')) continue;
  const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true);
  sf.forEachChild((cls) => {
    if (!ts.isClassDeclaration(cls)) return;
    // tipos dos campos injetados
    const fieldType = {};
    for (const m of cls.members) if (ts.isConstructorDeclaration(m)) for (const p of m.parameters) if (p.type) fieldType[p.name.getText(sf)] = p.type.getText(sf);
    const ctlRoute = (ts.getDecorators(cls) ?? []).map((d) => d.getText(sf)).find((t) => t.startsWith('@Controller')) ?? '';
    for (const m of cls.members) {
      if (!ts.isMethodDeclaration(m)) continue;
      const decs = (ts.getDecorators(m) ?? []).map((d) => d.getText(sf));
      const route = decs.find((d) => /^@(Get|Post|Put|Patch|Delete)\(/.test(d));
      if (!route) continue;
      const urlParams = m.parameters.filter((p) => (ts.getDecorators(p) ?? []).some((d) => d.getText(sf).startsWith('@Param('))).map((p) => p.name.getText(sf));
      if (!urlParams.length) continue;
      const body = m.body.getText(sf);
      // chamada this.campo.metodo(args)
      const call = body.match(/this\.(\w+)\.(\w+)\(([^)]*)\)/);
      let alvo = null, verdict = 'controller';
      let text = body, pmap = Object.fromEntries(urlParams.map((p) => [p, p]));
      if (call && fieldType[call[1]] && methods.has(`${fieldType[call[1]]}.${call[2]}`)) {
        alvo = `${fieldType[call[1]]}.${call[2]}`;
        const t = methods.get(alvo);
        const args = call[3].split(',').map((x) => x.trim());
        pmap = {};
        args.forEach((a, i) => { if (urlParams.includes(a) && t.params[i]) pmap[a] = t.params[i]; });
        text = t.text;
      }
      for (const [up, local] of Object.entries(pmap)) {
        // primeira consulta prisma que menciona o parâmetro
        const re = new RegExp(`(prisma|tx|db)\\.(\\w+)\\.(\\w+)\\(\\{[^;]*?\\b${local}\\b[^;]*?;`, 's');
        const q = text.match(re);
        if (!q) { out.push({ rota: `${ctlRoute} ${route}`, metodo: alvo ?? `${cls.name.text}.${m.name.getText(sf)}`, param: up, resultado: 'sem consulta direta (repassa adiante)' }); continue; }
        const ok = /tenantId/.test(q[0]);
        out.push({ rota: `${ctlRoute} ${route}`, metodo: alvo ?? `${cls.name.text}.${m.name.getText(sf)}`, param: up, resultado: ok ? 'ok' : 'SEM tenantId', consulta: q[0].slice(0, 140).replace(/\s+/g, ' ') });
      }
    }
  });
}
const c = (r) => out.filter((o) => o.resultado === r).length;
console.log(`rotas/params: ${out.length} | ok: ${c('ok')} | SEM tenantId: ${c('SEM tenantId')} | repassa: ${c('sem consulta direta (repassa adiante)')}`);
for (const o of out.filter((o) => o.resultado === 'SEM tenantId')) console.log(`- ${o.rota} | ${o.metodo} (${o.param})\n    ${o.consulta}`);
if (process.argv[2] === '--json') console.log(JSON.stringify(out, null, 1));
