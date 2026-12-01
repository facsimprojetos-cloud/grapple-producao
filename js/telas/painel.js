import { db, ctx } from '../app.js';
import { h, num, data, chip, ler, hojeISO, cadastros } from '../util.js';

export async function render(el) {
  const [peds, ag, lotes, cad, falta] = await Promise.all([
    ler(db.from('v_pedidos').select('id,numero,cliente_nome,tipo,previsao_entrega,pecas,alocado,produzido,saldo,status_producao').eq('situacao', 'ATIVO')),
    ler(db.from('v_agregador').select('modelo_chave,modelo_nome,cor,saldo')),
    ler(db.from('v_lotes').select('id,numero,etapa_codigo,etapa_nome,pecas,previsao,modelo_nome,cor,corte_confirmado_em').eq('situacao', 'EM_PRODUCAO')),
    cadastros(db),
    ler(db.from('v_estoque').select('id,nome,unidade,decimais,a_comprar,estoque').eq('ativo', true).gt('a_comprar', 0)),
  ]);
  const hoje = hojeISO();
  const atrasados = peds.filter(p => p.previsao_entrega && p.previsao_entrega < hoje && p.status_producao !== 'PRONTO').sort((a, b) => a.previsao_entrega.localeCompare(b.previsao_entrega));
  const prontos = peds.filter(p => p.status_producao === 'PRONTO');
  const modelos = new Map(); ag.forEach(a => { const m = modelos.get(a.modelo_chave) || { nome: a.modelo_nome, cor: a.cor, saldo: 0 }; m.saldo += a.saldo; modelos.set(a.modelo_chave, m); });
  const top = [...modelos.entries()].sort((a, b) => b[1].saldo - a[1].saldo).slice(0, 8);
  const kpi = (rot, val, sub, href, cls = '') => `<a class="kpi ${cls}" href="${href}"><div class="rot">${rot}</div><div class="val">${val}</div><div class="peq muted">${sub}</div></a>`;
  el.innerHTML = `
    <div class="cab"><div><h1>Olá, ${h(ctx.nome)}</h1><p>Pedidos, saldo a produzir e lotes em andamento.</p></div></div>
    <div class="grade g4">
      ${kpi('Pedidos ativos', peds.length, num(peds.reduce((a, p) => a + p.pecas, 0)) + ' peças', '#/pedidos')}
      ${kpi('Sem lote (a produzir)', num(ag.reduce((a, x) => a + x.saldo, 0)), modelos.size + ' modelo(s)', '#/agregador', ag.length ? 'alerta' : '')}
      ${kpi('Em produção', num(lotes.reduce((a, l) => a + l.pecas, 0)), lotes.length + ' lote(s)', '#/lotes')}
      ${kpi('Pedidos prontos', prontos.length, 'para entregar', '#/pedidos', prontos.length ? 'ok' : '')}
    </div>
    <div class="grade g4" style="margin-top:12px">
      ${kpi('Insumos a comprar', falta.length, falta.length ? falta.slice(0, 3).map(f => f.nome).join(', ') + (falta.length > 3 ? '…' : '') : 'estoque cobre a necessidade', '#/insumos', falta.length ? 'alerta' : 'ok')}
      ${kpi('Lotes com corte pendente', lotes.filter(l => !l.corte_confirmado_em).length, 'aguardando lançamento do corte', '#/lotes', lotes.some(l => !l.corte_confirmado_em) ? 'alerta' : '')}
    </div>
    <div class="grade g2" style="margin-top:18px">
      <div class="card"><h2>Lotes por etapa</h2>
        <table><tbody>${cad.etapas.filter(e => e.ativo).map(e => { const ls = lotes.filter(l => l.etapa_codigo === e.codigo);
          return `<tr><td>${h(e.nome)}</td><td class="n">${ls.length} lote(s)</td><td class="n forte">${num(ls.reduce((a, l) => a + l.pecas, 0))} pç</td><td>${ls.some(l => l.previsao && l.previsao < hoje) ? chip('atrasado', 'erro') : ''}</td></tr>`; }).join('')}</tbody></table></div>
      <div class="card"><h2>Maiores saldos sem lote</h2>
        ${top.length ? `<table><tbody>${top.map(([k, m]) => `<tr><td>${h(m.nome)} ${m.cor ? '· ' + h(m.cor) : ''}<div class="peq muted">${h(k)}</div></td><td class="n forte">${num(m.saldo)}</td></tr>`).join('')}</tbody></table>
          <a class="btn" href="#/agregador" style="margin-top:8px">Montar lote</a>` : '<p class="muted">Tudo já está em lote.</p>'}</div>
    </div>
    <div class="card"><h2>Pedidos atrasados ${atrasados.length ? chip(atrasados.length, 'erro') : ''}</h2>
      ${atrasados.length ? `<table><thead><tr><th>Pedido</th><th>Cliente</th><th>Entrega</th><th class="n">Peças</th><th class="n">Prontas</th><th class="n">Sem lote</th></tr></thead><tbody>${atrasados.slice(0, 15).map(p => `<tr><td class="forte">${h(p.numero)}</td><td>${h(p.cliente_nome)}</td><td>${data(p.previsao_entrega)}</td>
        <td class="n">${num(p.pecas)}</td><td class="n">${num(p.produzido)}</td><td class="n">${num(p.saldo)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nenhum pedido atrasado.</p>'}</div>`;
}
