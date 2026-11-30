import { db, ctx } from '../app.js';
import { h, num, moeda, data, chip, ler, hojeISO } from '../util.js';

// Painel comercial: o que está em negociação, o que pode virar pedido e quanto converte.
export async function render(el) {
  const desde = new Date(Date.now() - 90 * 86400000).toLocaleDateString('en-CA');
  const [orcs, peds] = await Promise.all([
    ler(db.from('v_orcamentos').select('id,numero,tipo,status,total,pecas,cliente_nome,data,vencido,valido_ate,motivo_recusa,criado_em').gte('data', desde)),
    ler(db.from('v_pedidos').select('id,numero,cliente_nome,status,total,pecas,previsao_entrega').in('status', ['ABERTO', 'EM_PRODUCAO']).order('previsao_entrega', { ascending: true, nullsFirst: false })),
  ]);
  const cli = orcs.filter(o => o.tipo === 'CLIENTE');
  const st = (s, l = cli) => l.filter(o => o.status === s);
  const soma = (l) => l.reduce((a, o) => a + Number(o.total), 0);
  const fechados = cli.filter(o => ['PEDIDO', 'RECUSADO'].includes(o.status));
  const conv = fechados.length ? Math.round(100 * st('PEDIDO').length / fechados.length) : null;
  const convValor = soma(fechados) ? Math.round(100 * soma(st('PEDIDO')) / soma(fechados)) : null;
  const motivos = new Map(); st('RECUSADO').forEach(o => { const k = (o.motivo_recusa || 'Sem motivo').trim(); motivos.set(k, (motivos.get(k) || 0) + 1); });
  const vencendo = cli.filter(o => ['ELABORACAO', 'ENVIADO'].includes(o.status)).sort((a, b) => String(a.valido_ate).localeCompare(String(b.valido_ate))).slice(0, 10);
  const hoje = hojeISO();
  const estoque = orcs.filter(o => o.tipo === 'ESTOQUE' && ['ELABORACAO', 'APROVADO'].includes(o.status));
  const kpi = (rot, val, sub = '', cls = '') => `<a class="kpi ${cls}" href="#/orcamentos"><div class="rot">${rot}</div><div class="val">${val}</div><div class="peq muted">${sub}</div></a>`;
  el.innerHTML = `
    <div class="cab"><div><h1>Olá, ${h(ctx.nome)}</h1><p>Orçamentos dos últimos 90 dias.</p></div></div>
    <h2>Funil de clientes</h2>
    <div class="grade g4">
      ${kpi('Em elaboração', st('ELABORACAO').length, moeda(soma(st('ELABORACAO'))))}
      ${kpi('Enviados · aguardando', st('ENVIADO').length, moeda(soma(st('ENVIADO'))))}
      ${kpi('Aprovados · virar pedido', st('APROVADO').length, moeda(soma(st('APROVADO'))), st('APROVADO').length ? 'ok' : '')}
      ${kpi('Viraram pedido', st('PEDIDO').length, moeda(soma(st('PEDIDO'))))}
    </div>
    <div class="grade g4" style="margin-top:12px">
      ${kpi('Conversão (qtd.)', conv == null ? '—' : conv + '%', 'pedidos ÷ (pedidos + recusados)')}
      ${kpi('Conversão (R$)', convValor == null ? '—' : convValor + '%', 'em valor')}
      ${kpi('Recusados', st('RECUSADO').length, moeda(soma(st('RECUSADO'))), st('RECUSADO').length ? 'erro' : '')}
      ${kpi('Produção p/ estoque', estoque.length, num(estoque.reduce((a, o) => a + o.pecas, 0)) + ' peças a aprovar/produzir')}
    </div>
    <div class="grade g2" style="margin-top:18px">
      <div class="card"><h2>Em negociação · por validade</h2>
        ${vencendo.length ? `<table><tbody>${vencendo.map(o => `<tr><td class="forte">${h(o.numero)}</td><td>${h(o.cliente_nome)}</td><td class="n">${moeda(o.total)}</td>
          <td>${o.vencido ? chip('Vencido ' + data(o.valido_ate), 'erro') : o.valido_ate <= hoje ? chip('Vence hoje', 'alerta') : 'até ' + data(o.valido_ate)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nada em negociação.</p>'}</div>
      <div class="card"><h2>Por que perdemos</h2>
        ${motivos.size ? `<table><tbody>${[...motivos.entries()].sort((a, b) => b[1] - a[1]).map(([m, q]) => `<tr><td>${h(m)}</td><td class="n">${q}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nenhum orçamento recusado.</p>'}</div>
    </div>
    <div class="card"><h2>Pedidos em andamento</h2>
      ${peds.length ? `<table><thead><tr><th>Pedido</th><th>Cliente / destino</th><th>Previsão</th><th class="n">Peças</th><th class="n">Total</th></tr></thead><tbody>${peds.slice(0, 15).map(p => `<tr><td class="forte">${h(p.numero)}</td><td>${h(p.cliente_nome)}</td>
        <td>${data(p.previsao_entrega)} ${p.previsao_entrega && p.previsao_entrega < hoje ? chip('Atrasado', 'erro') : ''}</td><td class="n">${num(p.pecas)}</td><td class="n">${moeda(p.total)}</td></tr>`).join('')}</tbody></table>`
        : '<p class="muted">Nenhum pedido em andamento.</p>'}</div>`;
}
