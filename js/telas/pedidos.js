import { db, tem } from '../app.js';
import { h, num, moeda, data, chip, ler, toast, msgErro, modal, pedirTexto, STATUS_PED, NOME_PERS, imprimirHtml, cabecalhoDoc, nomeArquivo, hojeISO } from '../util.js';

let filtro = { busca: '', tipo: '', status: 'ATIVOS' };
const COR = { ABERTO: 'info', EM_PRODUCAO: 'alerta', CONCLUIDO: 'ok', CANCELADO: 'erro' };

export async function render(el) {
  let q = db.from('v_pedidos').select('*').order('criado_em', { ascending: false }).limit(500);
  if (filtro.status === 'ATIVOS') q = q.in('status', ['ABERTO', 'EM_PRODUCAO']);
  else if (filtro.status) q = q.eq('status', filtro.status);
  if (filtro.tipo) q = q.eq('tipo', filtro.tipo);
  const lista = await ler(q);
  const b = filtro.busca.toLowerCase();
  const f = lista.filter(p => !b || [p.numero, p.cliente_nome, p.orcamento_numero, p.vendedor].join(' ').toLowerCase().includes(b));
  const hoje = hojeISO();
  el.innerHTML = `
    <div class="cab"><div><h1>Pedidos</h1><p>Gerados a partir dos orçamentos aprovados. Cada linha (produto × cor × tamanho) é o saldo que vai para as ordens de produção.</p></div></div>
    <div class="filtros">
      <label class="campo">Buscar<input id="busca" value="${h(filtro.busca)}" placeholder="Pedido, cliente, orçamento…"></label>
      <label class="campo">Situação<select id="status">${[['ATIVOS', 'Em aberto e em produção'], ['', 'Todas'], ...Object.entries(STATUS_PED)].map(([k, r]) => `<option value="${k}" ${filtro.status === k ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
      <label class="campo">Tipo<select id="tipo"><option value="">Todos</option><option value="CLIENTE" ${filtro.tipo === 'CLIENTE' ? 'selected' : ''}>Clientes</option><option value="ESTOQUE" ${filtro.tipo === 'ESTOQUE' ? 'selected' : ''}>Estoque</option></select></label>
    </div>
    <div class="tabela-wrap"><table><thead><tr><th>Pedido</th><th>Cliente / destino</th><th>Orçamento</th><th>Data</th><th>Previsão</th><th class="n">Peças</th><th class="n">Total</th><th>Situação</th></tr></thead>
      <tbody>${f.map(p => `<tr data-id="${p.id}" style="cursor:pointer"><td class="forte">${h(p.numero)}</td><td>${h(p.cliente_nome)} ${p.tipo === 'ESTOQUE' ? chip('Estoque', 'info') : ''}</td>
        <td>${h(p.orcamento_numero || '')}</td><td>${data(p.data)}</td>
        <td>${data(p.previsao_entrega)} ${p.previsao_entrega && p.previsao_entrega < hoje && ['ABERTO', 'EM_PRODUCAO'].includes(p.status) ? chip('Atrasado', 'erro') : ''}</td>
        <td class="n">${num(p.pecas)}</td><td class="n">${moeda(p.total)}</td><td>${chip(STATUS_PED[p.status], COR[p.status])}</td></tr>`).join('')
        || '<tr><td colspan="8" class="vazio">Nenhum pedido.</td></tr>'}</tbody>
      ${f.length ? `<tfoot><tr><th colspan="5">${f.length} pedido(s)</th><th class="n">${num(f.reduce((a, p) => a + p.pecas, 0))}</th><th class="n">${moeda(f.reduce((a, p) => a + Number(p.total), 0))}</th><th></th></tr></tfoot>` : ''}</table></div>`;
  el.querySelector('#busca').onchange = (e) => { filtro.busca = e.target.value; render(el); };
  el.querySelector('#status').onchange = (e) => { filtro.status = e.target.value; render(el); };
  el.querySelector('#tipo').onchange = (e) => { filtro.tipo = e.target.value; render(el); };
  el.querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = () => abrir(f.find(p => p.id === tr.dataset.id), () => render(el)));
}

// Agrupa as linhas (uma por tamanho) de volta por produto/cor para exibir
function agrupar(itens) {
  const m = new Map();
  itens.forEach(i => {
    const k = i.orcamento_item_id || i.id;
    if (!m.has(k)) m.set(k, { ...i, linhas: [] });
    m.get(k).linhas.push(i);
  });
  return [...m.values()];
}
const persTxt = (l) => (l || []).map(p => `${NOME_PERS[p.tipo] || p.tipo}${p.posicao ? ' · ' + p.posicao : ''}${p.descricao ? ': ' + p.descricao : ''}`);

async function abrir(p, depois) {
  const itens = await ler(db.from('pedido_itens').select('*').eq('pedido_id', p.id).order('ordem'));
  const grupos = agrupar(itens);
  const ativo = !['CANCELADO'].includes(p.status);
  const corpo = `
    <div class="grade g4">
      <div><small class="muted">Cliente / destino</small><div class="forte">${h(p.cliente_nome)}</div></div>
      <div><small class="muted">Orçamento</small><div>${h(p.orcamento_numero || '—')}</div></div>
      <div><small class="muted">Vendedor</small><div>${h(p.vendedor || '—')}</div></div>
      <div><small class="muted">Total</small><div class="forte">${moeda(p.total)}</div></div>
    </div>
    ${p.status === 'CANCELADO' ? `<div class="erro-box" style="margin-top:10px">Cancelado em ${data(p.cancelado_em)}: ${h(p.motivo_cancelamento || '')}</div>` : ''}
    <h3 style="margin-top:14px">Itens</h3>
    ${grupos.map(g => `<div class="card" style="padding:10px;margin-bottom:8px">
      <b>${h([g.referencia, g.descricao].filter(Boolean).join(' · '))}</b> <span class="muted">${h([g.tecido, g.cor].filter(Boolean).join(' / '))}</span>
      ${persTxt(g.personalizacoes).length ? `<div class="peq">${persTxt(g.personalizacoes).map(x => chip(x, 'info')).join(' ')}</div>` : ''}
      <div class="grade-tam">${g.linhas.map(l => `<div class="gt tem"><b>${h(l.tamanho || 'Qtd')}</b><span class="forte">${l.quantidade}</span></div>`).join('')}</div>
      ${g.observacao ? `<div class="peq" style="margin-top:4px">Obs.: ${h(g.observacao)}</div>` : ''}
    </div>`).join('')}
    ${ativo && tem('comercial') ? `<form id="fp" class="grade g3" style="margin-top:12px">
      <label class="campo">Situação<select name="status">${['ABERTO', 'EM_PRODUCAO', 'CONCLUIDO'].map(s => `<option value="${s}" ${p.status === s ? 'selected' : ''}>${STATUS_PED[s]}</option>`).join('')}</select></label>
      <label class="campo">Previsão de entrega<input type="date" name="previsao" value="${h(p.previsao_entrega || '')}"></label>
      <label class="campo" style="grid-column:1/-1">Observações<textarea class="inp" name="obs">${h(p.observacoes || '')}</textarea></label></form>` : ''}`;
  const botoes = [{ texto: 'Fechar' }, { texto: 'Imprimir', acao: () => { imprimir(p, grupos); } }];
  if (ativo && tem('supervisor')) botoes.push({ texto: 'Cancelar pedido', classe: 'perigo', acao: async () => {
    const m = await pedirTexto('Cancelar pedido', `Cancelar o pedido <b>${h(p.numero)}</b>? O orçamento volta para "Aprovado".`, { botao: 'Cancelar pedido' });
    if (!m) return false;
    const { error } = await db.rpc('pedido_cancelar', { p_id: p.id, p_motivo: m });
    if (error) { toast(msgErro(error), 'erro'); return false; }
    toast('Pedido cancelado.', 'ok'); depois();
  } });
  if (ativo && tem('comercial')) botoes.push({ texto: 'Salvar', classe: 'pri', acao: async (el) => {
    const f = el.querySelector('#fp');
    const { error } = await db.rpc('pedido_atualizar', { p_id: p.id, p_previsao: f.previsao.value || null, p_observacoes: f.obs.value, p_status: f.status.value });
    if (error) { toast(msgErro(error), 'erro'); return false; }
    toast('Pedido atualizado.', 'ok'); depois();
  } });
  modal({ titulo: `Pedido ${p.numero}`, corpo, botoes, largo: true });
}

function imprimir(p, grupos) {
  imprimirHtml(`<div class="doc">
    ${cabecalhoDoc('PEDIDO', `${p.numero} · ${data(p.data)}`)}
    <table class="info">
      <tr><td>${p.tipo === 'ESTOQUE' ? 'Destino' : 'Cliente'}</td><td><b>${h(p.cliente_nome)}</b></td><td>Orçamento</td><td>${h(p.orcamento_numero || '—')}</td></tr>
      <tr><td>Previsão de entrega</td><td>${data(p.previsao_entrega) || '—'}</td><td>Peças</td><td>${num(p.pecas)}</td></tr>
    </table>
    <h3>Itens</h3>
    ${grupos.map((g, i) => `<div style="margin-top:3mm;page-break-inside:avoid"><b>${i + 1}. ${h([g.referencia, g.descricao, g.tecido, g.cor].filter(Boolean).join(' – '))}</b>
      <table style="width:auto"><thead><tr>${g.linhas.map(l => `<th class="n">${h(l.tamanho || 'Qtd')}</th>`).join('')}<th class="n">Total</th></tr></thead>
      <tbody><tr>${g.linhas.map(l => `<td class="n">${l.quantidade}</td>`).join('')}<td class="n"><b>${g.linhas.reduce((a, l) => a + l.quantidade, 0)}</b></td></tr></tbody></table>
      ${persTxt(g.personalizacoes).length ? `<div>Personalização: ${persTxt(g.personalizacoes).map(h).join(' · ')}</div>` : ''}
      ${g.observacao ? `<div>Obs.: ${h(g.observacao)}</div>` : ''}</div>`).join('')}
    ${p.observacoes ? `<h3>Observações</h3><p>${h(p.observacoes)}</p>` : ''}
  </div>`, nomeArquivo(['Pedido', p.numero, p.cliente_nome]));
}
