import { db, tem } from '../app.js';
import { h, num, data, chip, ler, toast, msgErro, confirmar, cadastros, nomeModelo, ordTam, hojeISO, qtd } from '../util.js';
import { imprimirFichaLote } from './lotes.js';

// Agregador: soma o saldo a produzir de todos os pedidos ativos, por modelo (modelo + cor) e tamanho.
// Daqui se monta o lote de produção: escolhe quais pedidos entram (e quanto) e acrescenta peças a mais para o estoque.
let filtro = { busca: '', categoria: '' };
let montando = null;   // { chave, linhas, extras }
let el0 = null;

export async function render(el) {
  el0 = el; el.oninput = null;
  if (montando) return montar();
  const [ag, cad] = await Promise.all([ler(db.from('v_agregador').select('*')), cadastros(db)]);
  const porModelo = new Map();
  ag.forEach(a => {
    const m = porModelo.get(a.modelo_chave) || { chave: a.modelo_chave, nome: a.modelo_nome, cor: a.cor, categoria: a.categoria, saldo: 0, pedidos: new Set(), prev: null, antigo: null, tams: [] };
    m.saldo += a.saldo; m.tams.push(a);
    if (a.previsao_mais_cedo && (!m.prev || a.previsao_mais_cedo < m.prev)) m.prev = a.previsao_mais_cedo;
    if (a.pedido_mais_antigo && (!m.antigo || a.pedido_mais_antigo < m.antigo)) m.antigo = a.pedido_mais_antigo;
    porModelo.set(a.modelo_chave, m);
  });
  let lista = [...porModelo.values()];
  lista.forEach(m => m.tams.sort((a, b) => a.tamanho_ordem - b.tamanho_ordem));
  const cats = [...new Set(lista.map(m => m.categoria || 'Sem categoria'))].sort();
  const b = filtro.busca.toLowerCase();
  lista = lista.filter(m => (!filtro.categoria || (m.categoria || 'Sem categoria') === filtro.categoria) &&
    (!b || [m.chave, m.nome, m.cor].join(' ').toLowerCase().includes(b)))
    .sort((a, b) => (a.prev || '9999').localeCompare(b.prev || '9999') || b.saldo - a.saldo);
  const hoje = hojeISO(), pode = tem('pcp');
  el.innerHTML = `
    <div class="cab"><div><h1>Montar lote</h1><p>Saldo a produzir somando todos os pedidos ativos, por modelo e cor. Escolha um modelo para montar o lote do corte.</p></div></div>
    <div class="filtros">
      <label class="campo">Buscar<input id="busca" value="${h(filtro.busca)}" placeholder="SKU, modelo, cor…"></label>
      <label class="campo">Categoria<select id="cat"><option value="">Todas</option>${cats.map(c => `<option ${filtro.categoria === c ? 'selected' : ''}>${h(c)}</option>`).join('')}</select></label>
      <div class="campo">Total<b style="display:block;margin-top:10px">${num(lista.reduce((a, m) => a + m.saldo, 0))} peças em ${lista.length} modelo(s)</b></div>
    </div>
    ${lista.length ? `<div class="grade g3">${lista.map(m => `<div class="card" style="margin:0">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
        <div><b>${h(m.nome)}</b> ${m.cor ? chip(m.cor, 'info') : ''}<div class="peq muted">${h(m.chave)} · ${h(m.categoria || '')}</div></div>
        <div style="text-align:right"><div style="font-size:1.6rem;font-weight:900;line-height:1">${num(m.saldo)}</div><div class="peq muted">peças</div></div></div>
      <div class="grade-tam">${m.tams.map(t => `<div class="gt tem"><b>${h(t.tamanho || t.sku)}</b><span class="forte">${t.saldo}</span></div>`).join('')}</div>
      <div class="peq" style="margin-top:8px">${Math.max(...m.tams.map(t => t.pedidos))} pedido(s) · mais antigo ${data(m.antigo)}
        ${m.prev ? ` · entrega ${data(m.prev)} ${m.prev < hoje ? chip('atrasado', 'erro') : ''}` : ''}</div>
      ${pode ? `<button class="btn pri" data-montar="${h(m.chave)}" style="margin-top:10px;width:100%">Montar lote</button>` : ''}
    </div>`).join('')}</div>` : '<div class="card vazio">Nenhum saldo a produzir. Importe pedidos do Tiny em <a href="#/pedidos">Pedidos</a>.</div>'}`;
  el.querySelector('#busca').onchange = (e) => { filtro.busca = e.target.value; render(el); };
  el.querySelector('#cat').onchange = (e) => { filtro.categoria = e.target.value; render(el); };
  el.querySelectorAll('[data-montar]').forEach(bt => bt.onclick = () => iniciar(bt.dataset.montar));
}

async function iniciar(chave) {
  const [itens, cad] = await Promise.all([
    ler(db.from('v_pedido_itens').select('*').eq('modelo_chave', chave).eq('pedido_situacao', 'ATIVO').gt('saldo', 0)),
    cadastros(db, true),
  ]);
  const tams = cad.skus.filter(s => s.modelo_chave === chave && s.ativo).sort((a, b) => ordTam(cad, a.tamanho) - ordTam(cad, b.tamanho));
  itens.forEach(i => { if (!tams.some(s => s.sku === i.sku)) tams.push({ sku: i.sku, tamanho: i.tamanho }); });
  // uma linha por pedido, com o saldo de cada SKU
  const ped = new Map();
  itens.sort((a, b) => (a.previsao_entrega || '9999').localeCompare(b.previsao_entrega || '9999') || String(a.pedido_data).localeCompare(String(b.pedido_data)))
    .forEach(i => {
      const p = ped.get(i.pedido_id) || { pedido_id: i.pedido_id, numero: i.pedido_numero, cliente: i.cliente_nome, tipo: i.pedido_tipo, previsao: i.previsao_entrega, data: i.pedido_data, incluir: true, itens: {} };
      p.itens[i.sku] = { id: i.id, saldo: i.saldo, qtd: i.saldo };
      ped.set(i.pedido_id, p);
    });
  const [consumo, estoque] = await Promise.all([
    ler(db.from('estrutura').select('sku,mp_id,parte,quantidade').in('sku', tams.map(s => s.sku))),
    ler(db.from('v_estoque').select('id,codigo,nome,unidade,decimais,estoque,em_compra')),
  ]);
  consumo.forEach(c => { c.mp = estoque.find(m => m.id === c.mp_id); });
  montando = { chave, modelo: cad.modMap.get(chave), tams, consumo, linhas: [...ped.values()], extras: {}, previsao: '', observacao: '' };
  montar();
}

function totais() {
  const t = {}; let geral = 0;
  montando.tams.forEach(s => {
    let q = montando.linhas.filter(l => l.incluir).reduce((a, l) => a + (l.itens[s.sku] ? (+l.itens[s.sku].qtd || 0) : 0), 0);
    q += +montando.extras[s.sku] || 0;
    t[s.sku] = q; geral += q;
  });
  return { t, geral };
}

function htmlTecido() {
  const { t } = totais();
  if (!montando.consumo.length) return '<p class="muted peq">Este modelo ainda não tem estrutura de produto. Cadastre em Suprimentos › Estrutura de produto.</p>';
  const g = new Map();
  montando.consumo.forEach(c => { if (!t[c.sku] || !c.mp) return; const r = g.get(c.mp_id) || { mp: c.mp, partes: new Set(), q: 0 }; r.q += t[c.sku] * Number(c.quantidade); if (c.parte) r.partes.add(c.parte); g.set(c.mp_id, r); });
  if (!g.size) return '<p class="muted peq">Escolha as quantidades para ver os insumos.</p>';
  return `<table><thead><tr><th>Matéria-prima</th><th>Parte</th><th>Un.</th><th class="n">Necessário</th><th class="n">Estoque</th><th class="n">Em compra</th></tr></thead>
    <tbody>${[...g.values()].map(r => `<tr><td class="forte">${h(r.mp.codigo)} · ${h(r.mp.nome)}</td><td>${h([...r.partes].join(', '))}</td><td>${h(r.mp.unidade)}</td>
      <td class="n forte">${qtd(r.q, r.mp.decimais)}</td><td class="n" ${Number(r.mp.estoque) < r.q ? 'style="color:var(--erro);font-weight:700"' : ''}>${qtd(r.mp.estoque, r.mp.decimais)}</td>
      <td class="n">${Number(r.mp.em_compra) ? qtd(r.mp.em_compra, r.mp.decimais) : ''}</td></tr>`).join('')}</tbody></table>`;
}

function montar() {
  const el = el0, M = montando, { t, geral } = totais();
  const hoje = hojeISO();
  el.innerHTML = `
    <div class="cab"><div><h1>Novo lote · ${h(nomeModelo(M.modelo) || M.chave)}</h1><p>${h(M.chave)} · marque os pedidos que entram no corte; ajuste a quantidade se for produzir só parte. A linha "Estoque" acrescenta peças a mais.</p></div>
      <button class="btn" id="voltar">← Voltar</button></div>
    <div class="tabela-wrap"><table><thead><tr><th><input type="checkbox" id="todos" ${M.linhas.every(l => l.incluir) ? 'checked' : ''}></th><th>Pedido</th><th>Cliente</th><th>Entrega</th>
      ${M.tams.map(s => `<th class="n">${h(s.tamanho || s.sku)}</th>`).join('')}<th class="n">Total</th></tr></thead>
      <tbody>${M.linhas.map((l, i) => `<tr ${l.incluir ? '' : 'style="opacity:.45"'}><td><input type="checkbox" data-inc="${i}" ${l.incluir ? 'checked' : ''}></td>
        <td class="forte">${h(l.numero)}</td><td>${h(l.cliente)} ${l.tipo === 'ESTOQUE' ? chip('Estoque', 'info') : ''}</td>
        <td>${data(l.previsao) || '<span class="muted">—</span>'} ${l.previsao && l.previsao < hoje ? chip('atrasado', 'erro') : ''}</td>
        ${M.tams.map(s => { const x = l.itens[s.sku]; return `<td class="n">${x ? `<input data-l="${i}" data-sku="${h(s.sku)}" value="${x.qtd}" inputmode="numeric" style="width:56px;text-align:right" ${l.incluir ? '' : 'disabled'}><div class="peq muted">de ${x.saldo}</div>` : ''}</td>`; }).join('')}
        <td class="n forte" data-tl="${i}">${l.incluir ? Object.values(l.itens).reduce((a, x) => a + (+x.qtd || 0), 0) : 0}</td></tr>`).join('')}
        <tr style="background:var(--acento-2)"><td></td><td class="forte" colspan="3">+ Estoque (peças a mais)</td>
        ${M.tams.map(s => `<td class="n"><input data-extra="${h(s.sku)}" value="${M.extras[s.sku] || ''}" placeholder="0" inputmode="numeric" style="width:56px;text-align:right"></td>`).join('')}
        <td class="n forte" id="tot-extra">${Object.values(M.extras).reduce((a, q) => a + (+q || 0), 0) || ''}</td></tr></tbody>
      <tfoot><tr><th colspan="4">Total do lote</th>${M.tams.map(s => `<th class="n" data-tt="${h(s.sku)}">${t[s.sku] || ''}</th>`).join('')}<th class="n" id="tot">${num(geral)}</th></tr></tfoot></table></div>
    <div class="card" style="margin-top:12px"><h2>Insumos para o corte</h2><div id="tecido" class="tabela-wrap">${htmlTecido()}</div>
      <p class="peq muted" style="margin-top:6px">Pela estrutura do produto. A baixa no estoque acontece no lançamento do corte, quando você confere o consumo real.</p></div>
    <div class="card grade g3" style="margin-top:12px">
      <label class="campo">Previsão de término<input type="date" id="prev" value="${h(M.previsao)}"></label>
      <label class="campo" style="grid-column:span 2">Observação (sai na ficha do lote)<input id="obs" value="${h(M.observacao)}" placeholder="Ex.: tecido rolo 12, enfesto 40 folhas"></label>
    </div>
    <div class="total-barra"><div>Lote com <b id="tot2">${num(geral)}</b> peças</div>
      <div class="acoes"><button class="btn pri" id="criar">Criar lote e imprimir ficha</button></div></div>`;

  el.querySelector('#voltar').onclick = () => { montando = null; render(el); };
  el.querySelector('#todos').onchange = (e) => { M.linhas.forEach(l => { l.incluir = e.target.checked; }); montar(); };
  el.querySelectorAll('[data-inc]').forEach(c => c.onchange = () => { M.linhas[+c.dataset.inc].incluir = c.checked; montar(); });
  el.querySelector('#prev').onchange = (e) => { M.previsao = e.target.value; };
  el.querySelector('#obs').oninput = (e) => { M.observacao = e.target.value; };
  el.oninput = (e) => {
    const x = e.target;
    if (x.dataset.l !== undefined) {
      const it = M.linhas[+x.dataset.l].itens[x.dataset.sku];
      let v = parseInt(x.value, 10); if (isNaN(v) || v < 0) v = 0;
      if (v > it.saldo) { v = it.saldo; x.value = v; toast(`Máximo ${it.saldo} (saldo do pedido). Para produzir a mais, use a linha Estoque.`, 'erro'); }
      it.qtd = v;
      el.querySelector(`[data-tl="${x.dataset.l}"]`).textContent = Object.values(M.linhas[+x.dataset.l].itens).reduce((a, y) => a + (+y.qtd || 0), 0);
    } else if (x.dataset.extra !== undefined) {
      M.extras[x.dataset.extra] = parseInt(x.value, 10) || 0;
      el.querySelector('#tot-extra').textContent = Object.values(M.extras).reduce((a, q) => a + (+q || 0), 0) || '';
    } else return;
    const { t, geral } = totais();
    M.tams.forEach(s => { const c = el.querySelector(`[data-tt="${CSS.escape(s.sku)}"]`); if (c) c.textContent = t[s.sku] || ''; });
    el.querySelector('#tot').textContent = num(geral); el.querySelector('#tot2').textContent = num(geral);
    el.querySelector('#tecido').innerHTML = htmlTecido();
  };
  el.querySelector('#criar').onclick = criar;
}

async function criar() {
  const M = montando, { geral } = totais();
  if (!geral) return toast('O lote está vazio.', 'erro');
  const alocacoes = M.linhas.filter(l => l.incluir).flatMap(l => Object.values(l.itens).filter(x => +x.qtd > 0).map(x => ({ pedido_item_id: x.id, quantidade: +x.qtd })));
  const extras = Object.entries(M.extras).filter(([, q]) => +q > 0).map(([sku, q]) => ({ sku, quantidade: +q }));
  const nPed = M.linhas.filter(l => l.incluir && Object.values(l.itens).some(x => +x.qtd > 0)).length;
  if (!await confirmar('Criar lote', `Criar o lote de <b>${h(nomeModelo(M.modelo) || M.chave)}</b> com <b>${num(geral)} peças</b> de ${nPed} pedido(s)${extras.length ? ' + estoque' : ''}?`, 'Criar lote')) return;
  const { data: id, error } = await db.rpc('lote_criar', { p: { modelo_chave: M.chave, alocacoes, extras, previsao: M.previsao || null, observacao: M.observacao } });
  if (error) return toast(msgErro(error), 'erro');
  toast('Lote criado.', 'ok');
  montando = null;
  await imprimirFichaLote(id);
  location.hash = '#/lotes';
}
