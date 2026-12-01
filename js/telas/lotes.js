import { db, tem } from '../app.js';
import { h, num, data, dataHora, chip, ler, toast, msgErro, modal, confirmar, pedirTexto, cadastros, nomeModelo, ordTam, hojeISO, imprimirHtml, cabecalhoDoc, nomeArquivo, qtd, numCampo } from '../util.js';

let filtro = { busca: '', ver: 'producao' };
let el0 = null;

export async function render(el) {
  el0 = el; el.oninput = null;
  const cad = await cadastros(db, true);
  const etapas = cad.etapas.filter(e => e.ativo);
  let q = db.from('v_lotes').select('*').order('criado_em', { ascending: false }).limit(300);
  q = filtro.ver === 'producao' ? q.eq('situacao', 'EM_PRODUCAO') : q.neq('situacao', 'EM_PRODUCAO');
  const lista = await ler(q);
  const b = filtro.busca.toLowerCase();
  const f = lista.filter(l => !b || [l.numero, l.modelo_chave, l.modelo_nome, l.cor].join(' ').toLowerCase().includes(b));
  const hoje = hojeISO(), pode = tem('producao');
  const card = (l) => `<article class="kcard ${pode ? 'arrasta' : ''}" data-id="${l.id}" draggable="${pode}">
      <div class="t"><span>${h(l.numero)}</span><span class="q">${num(l.pecas)} pç</span></div>
      <div class="d forte">${h(l.modelo_nome)} ${l.cor ? '· ' + h(l.cor) : ''}</div>
      <div class="d">${h(l.grade || '')}</div>
      <div class="d">${l.pedidos} pedido(s)${l.pecas_estoque ? ` · ${l.pecas_estoque} p/ estoque` : ''}</div>
      ${l.previsao ? `<div class="d">Prev. ${data(l.previsao)} ${l.previsao < hoje ? chip('atrasado', 'erro') : ''}</div>` : ''}
      <div class="d">${l.corte_confirmado_em ? chip('Corte lançado', 'ok') : chip('Corte pendente', 'alerta')}</div>
    </article>`;
  el.innerHTML = `
    <div class="cab"><div><h1>Lotes de produção</h1><p>${filtro.ver === 'producao' ? 'Arraste o lote para a etapa em que ele está. Clique para ver a composição, imprimir a ficha ou concluir.' : 'Lotes concluídos e cancelados.'}</p></div>
      <div class="abas" style="margin:0"><button data-ver="producao" class="${filtro.ver === 'producao' ? 'ativo' : ''}">Em produção</button><button data-ver="fim" class="${filtro.ver !== 'producao' ? 'ativo' : ''}">Concluídos / cancelados</button></div></div>
    <div class="filtros"><label class="campo">Buscar<input id="busca" value="${h(filtro.busca)}" placeholder="Lote, SKU, modelo…"></label></div>
    ${filtro.ver === 'producao' ? `<div class="kanban">${etapas.map(e => { const cs = f.filter(l => l.etapa_codigo === e.codigo);
      return `<section class="kcol" data-col="${h(e.codigo)}"><div class="kcol-cab">${h(e.nome)}<small>${cs.length} · ${num(cs.reduce((a, l) => a + l.pecas, 0))} pç</small></div>
        ${cs.map(card).join('') || '<div class="kvazio">Nenhum lote</div>'}</section>`; }).join('')}
      ${f.some(l => !etapas.some(e => e.codigo === l.etapa_codigo)) ? `<section class="kcol"><div class="kcol-cab">Etapa desativada</div>${f.filter(l => !etapas.some(e => e.codigo === l.etapa_codigo)).map(card).join('')}</section>` : ''}</div>`
    : `<div class="tabela-wrap"><table><thead><tr><th>Lote</th><th>Modelo</th><th>Grade</th><th class="n">Peças</th><th>Situação</th><th>Data</th></tr></thead>
      <tbody>${f.map(l => `<tr data-id="${l.id}" style="cursor:pointer"><td class="forte">${h(l.numero)}</td><td>${h(l.modelo_nome)} · ${h(l.cor || '')}<div class="peq muted">${h(l.modelo_chave)}</div></td>
        <td class="peq">${h(l.grade || '')}</td><td class="n">${num(l.pecas)}</td><td>${l.situacao === 'CONCLUIDO' ? chip('Concluído', 'ok') : chip('Cancelado', 'erro')}</td>
        <td>${dataHora(l.concluido_em || l.cancelado_em)}</td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Nenhum lote.</td></tr>'}</tbody></table></div>`}`;
  el.querySelectorAll('[data-ver]').forEach(bt => bt.onclick = () => { filtro.ver = bt.dataset.ver; render(el); });
  el.querySelector('#busca').onchange = (e) => { filtro.busca = e.target.value; render(el); };
  el.querySelectorAll('[data-id]').forEach(k => {
    k.onclick = () => abrir(k.dataset.id);
    k.ondragstart = (e) => e.dataTransfer.setData('text/plain', k.dataset.id);
  });
  el.querySelectorAll('.kcol[data-col]').forEach(col => {
    col.ondragover = (e) => { if (pode) { e.preventDefault(); col.classList.add('over'); } };
    col.ondragleave = () => col.classList.remove('over');
    col.ondrop = async (e) => {
      e.preventDefault(); col.classList.remove('over');
      const id = e.dataTransfer.getData('text/plain'), lote = lista.find(x => x.id === id);
      if (lote && !lote.corte_confirmado_em && col.dataset.col !== etapas[0]?.codigo) return lancarCorte(id);
      const { error } = await db.rpc('lote_mover', { p_id: id, p_etapa: col.dataset.col, p_obs: null });
      if (error) toast(msgErro(error), 'erro'); else toast('Lote movido.', 'ok');
      render(el);
    };
  });
}

async function dadosLote(id) {
  const [[l], itens, hist, cad, insumos] = await Promise.all([
    ler(db.from('v_lotes').select('*').eq('id', id)),
    ler(db.from('lote_itens').select('sku,quantidade,pedido_item_id,item:pedido_itens(pedido:pedidos(numero,cliente_nome,previsao_entrega,tipo))').eq('lote_id', id)),
    ler(db.from('lote_historico').select('*').eq('lote_id', id).order('id')),
    cadastros(db),
    ler(db.from('v_lote_insumos').select('*').eq('lote_id', id).order('codigo')),
  ]);
  const sk = (s) => cad.skuMap.get(s) || { sku: s, tamanho: s };
  const tams = [...new Set(itens.map(i => i.sku))].sort((a, b) => ordTam(cad, sk(a).tamanho) - ordTam(cad, sk(b).tamanho));
  const linhas = new Map();
  itens.forEach(i => {
    const p = i.item?.pedido;
    const k = p ? p.numero : '__estoque';
    const r = linhas.get(k) || { numero: p ? p.numero : 'Estoque', cliente: p ? p.cliente_nome : 'Peças a mais para o estoque', previsao: p?.previsao_entrega, q: {} };
    r.q[i.sku] = (r.q[i.sku] || 0) + i.quantidade;
    linhas.set(k, r);
  });
  const tot = {}; itens.forEach(i => { tot[i.sku] = (tot[i.sku] || 0) + i.quantidade; });
  return { insumos, l, tams, linhas: [...linhas.values()].sort((a, b) => (a.numero === 'Estoque') - (b.numero === 'Estoque')), tot, hist, cad, sk };
}

// Insumos do lote pela estrutura do produto (necessário = peças × consumo), com estoque atual e o que já foi baixado
function tabelaInsumos(d, impressao = false) {
  if (!d.insumos.length) return '<p class="muted peq">Nenhuma matéria-prima na estrutura deste modelo. Cadastre em Estrutura de produto.</p>';
  const lancado = !!d.l.corte_confirmado_em;
  return `<table><thead><tr><th>Código</th><th>Matéria-prima</th><th>Parte</th><th>Un.</th><th class="n">Necessário</th>
    ${impressao ? '<th class="n">Consumido</th>' : `<th class="n">Estoque</th>${lancado ? '<th class="n">Baixado</th>' : ''}`}</tr></thead>
    <tbody>${d.insumos.map(i => `<tr><td>${h(i.codigo)}</td><td class="forte">${h(i.nome)}</td><td>${h(i.partes || '')}</td><td>${h(i.unidade)}</td>
      <td class="n">${qtd(i.necessario, i.decimais)}</td>
      ${impressao ? '<td></td>' : `<td class="n" ${!lancado && Number(i.estoque) < Number(i.necessario) ? 'style="color:var(--erro);font-weight:700"' : ''}>${qtd(i.estoque, i.decimais)}</td>${lancado ? `<td class="n">${qtd(i.baixado, i.decimais)}</td>` : ''}`}</tr>`).join('')}</tbody></table>`;
}

// Janela de lançamento do corte: confere os insumos, mostra o estoque e baixa o que foi consumido
async function lancarCorte(id) {
  const d = await dadosLote(id), l = d.l;
  if (l.corte_confirmado_em) return toast('O corte deste lote já foi lançado.', 'erro');
  if (!tem('producao')) return toast('Lançar o corte exige o perfil Produção.', 'erro');
  const ins = d.insumos.map(i => ({ ...i, baixar: Number(i.necessario) }));
  const corpoLinhas = () => ins.map((i, k) => { const apos = Number(i.estoque) - (Number(String(i.baixar).replace(',', '.')) || 0);
    return `<tr><td>${h(i.codigo)}</td><td class="forte">${h(i.nome)}<div class="peq muted">${h(i.partes || '')}</div></td><td>${h(i.unidade)}</td>
      <td class="n">${qtd(i.necessario, i.decimais)}</td><td class="n">${qtd(i.estoque, i.decimais)}</td>
      <td><input data-k="${k}" inputmode="decimal" value="${numCampo(i.baixar)}" style="width:110px;text-align:right"></td>
      <td class="n" data-apos="${k}" style="${apos < 0 ? 'color:var(--erro);font-weight:700' : ''}">${qtd(apos, i.decimais)}</td></tr>`; }).join('');
  const faltam = () => ins.filter(i => Number(i.estoque) - (Number(String(i.baixar).replace(',', '.')) || 0) < 0);
  const m = modal({
    titulo: `Lançar corte · ${l.numero} · ${l.modelo_nome}${l.cor ? ' · ' + l.cor : ''}`, largo: true,
    corpo: `<p>${num(l.pecas)} peças (${h(l.grade || '')}). Confira o consumo de cada insumo, na unidade da matéria-prima. Ajuste se o corte gastou mais ou menos (sobra de enfesto, emendas). Ao confirmar, os insumos saem do estoque e o lote vai para a próxima etapa.</p>
      ${ins.length ? `<div class="tabela-wrap"><table><thead><tr><th>Código</th><th>Matéria-prima</th><th>Un.</th><th class="n">Pela estrutura</th><th class="n">Em estoque</th><th>Consumo real</th><th class="n">Estoque após</th></tr></thead>
        <tbody id="ins">${corpoLinhas()}</tbody></table></div>
        <div id="aviso" class="aviso-box" style="margin-top:10px;${faltam().length ? '' : 'display:none'}">Estoque insuficiente em <b id="nfalta">${faltam().length}</b> insumo(s). Dá para lançar mesmo assim (o saldo fica negativo até a compra ser recebida), mas confira.</div>`
        : '<div class="aviso-box">Este modelo não tem estrutura de produto: nenhum insumo será baixado. Cadastre a estrutura para controlar o consumo.</div>'}
      <label class="campo" style="margin-top:10px">Observação<input id="obs-corte" placeholder="Ex.: enfesto 40 folhas, sobra de 2 m"></label>`,
    botoes: [{ texto: 'Cancelar' }, { texto: 'Confirmar corte e baixar insumos', classe: 'pri', acao: async (el) => {
      if (faltam().length && !await confirmar('Estoque insuficiente', `${faltam().map(i => h(i.nome)).join(', ')} vai(ão) ficar com estoque negativo. Lançar o corte assim mesmo?`, 'Lançar mesmo assim', 'perigo')) return false;
      const linhas = ins.map(i => ({ mp_id: i.mp_id, quantidade: String(i.baixar).replace(',', '.') }));
      const { error } = await db.rpc('lote_confirmar_corte', { p_id: l.id, p_linhas: linhas, p_obs: el.querySelector('#obs-corte').value });
      if (error) { toast(msgErro(error), 'erro'); return false; }
      toast(`Corte do ${l.numero} lançado. Insumos baixados.`, 'ok'); render(el0);
    } }]
  });
  m.el.addEventListener('input', (e) => {
    const x = e.target; if (x.dataset.k === undefined) return;
    const i = ins[+x.dataset.k]; i.baixar = x.value;
    const apos = Number(i.estoque) - (Number(String(x.value).replace(',', '.')) || 0), c = m.el.querySelector(`[data-apos="${x.dataset.k}"]`);
    c.textContent = qtd(apos, i.decimais); c.style.color = apos < 0 ? 'var(--erro)' : ''; c.style.fontWeight = apos < 0 ? '700' : '';
    const n = faltam().length; m.el.querySelector('#aviso').style.display = n ? '' : 'none'; m.el.querySelector('#nfalta').textContent = n;
  });
}

function tabelaComposicao(d) {
  return `<table><thead><tr><th>Pedido</th><th>Cliente</th><th>Entrega</th>${d.tams.map(s => `<th class="n">${h(d.sk(s).tamanho || s)}</th>`).join('')}<th class="n">Total</th></tr></thead>
    <tbody>${d.linhas.map(r => `<tr><td class="forte">${h(r.numero)}</td><td>${h(r.cliente)}</td><td>${data(r.previsao)}</td>
      ${d.tams.map(s => `<td class="n">${r.q[s] || ''}</td>`).join('')}<td class="n forte">${Object.values(r.q).reduce((a, q) => a + q, 0)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><th colspan="3">Total</th>${d.tams.map(s => `<th class="n">${d.tot[s]}</th>`).join('')}<th class="n">${num(d.l.pecas)}</th></tr></tfoot></table>`;
}

async function abrir(id) {
  const d = await dadosLote(id), l = d.l;
  const emProd = l.situacao === 'EM_PRODUCAO';
  const etapas = d.cad.etapas.filter(e => e.ativo);
  const botoes = [{ texto: 'Fechar' }, { texto: 'Imprimir ficha', acao: () => { imprimirFicha(d); return false; } }];
  if (emProd && tem('pcp')) botoes.push({ texto: 'Cancelar lote', classe: 'perigo', acao: async () => {
    const m = await pedirTexto('Cancelar lote', `Cancelar o lote <b>${h(l.numero)}</b>? As peças voltam para o saldo dos pedidos (aparecem de novo em Montar lote).`, { botao: 'Cancelar lote' });
    if (!m) return false;
    const { error } = await db.rpc('lote_cancelar', { p_id: l.id, p_motivo: m });
    if (error) { toast(msgErro(error), 'erro'); return false; }
    toast('Lote cancelado.', 'ok'); render(el0);
  } });
  if (!emProd && l.situacao === 'CONCLUIDO' && tem('supervisor')) botoes.push({ texto: 'Reabrir lote', acao: async () => {
    const { error } = await db.rpc('lote_reabrir', { p_id: l.id });
    if (error) { toast(msgErro(error), 'erro'); return false; }
    toast('Lote reaberto.', 'ok'); render(el0);
  } });
  if (emProd && tem('producao') && !l.corte_confirmado_em) {
    botoes.push({ texto: 'Lançar corte (baixar insumos)', classe: 'pri', acao: (el, fechar) => { fechar(); lancarCorte(l.id); return false; } });
  }
  if (emProd && tem('producao') && l.corte_confirmado_em) {
    botoes.push({ texto: 'Mover de etapa', acao: async (el) => {
      const etapa = el.querySelector('#etapa').value, obs = el.querySelector('#obs-mov').value;
      const { error } = await db.rpc('lote_mover', { p_id: l.id, p_etapa: etapa, p_obs: obs });
      if (error) { toast(msgErro(error), 'erro'); return false; }
      toast('Lote movido.', 'ok'); render(el0);
    } });
    botoes.push({ texto: 'Concluir lote', classe: 'pri', acao: async (el) => {
      if (!await confirmar('Concluir lote', `O lote <b>${h(l.numero)}</b> terminou a produção? As peças contam como prontas nos pedidos.`, 'Concluir')) return false;
      const { error } = await db.rpc('lote_concluir', { p_id: l.id, p_obs: el.querySelector('#obs-mov').value });
      if (error) { toast(msgErro(error), 'erro'); return false; }
      toast('Lote concluído.', 'ok'); render(el0);
    } });
  }
  modal({
    titulo: `Lote ${l.numero} · ${l.modelo_nome}${l.cor ? ' · ' + l.cor : ''}`, largo: true, botoes,
    corpo: `<div class="grade g4">
        <div><small class="muted">Modelo</small><div class="forte">${h(l.modelo_chave)}</div></div>
        <div><small class="muted">Etapa</small><div>${l.situacao === 'EM_PRODUCAO' ? chip(l.etapa_nome, 'info') : l.situacao === 'CONCLUIDO' ? chip('Concluído', 'ok') : chip('Cancelado', 'erro')}</div></div>
        <div><small class="muted">Peças</small><div class="forte">${num(l.pecas)}</div></div>
        <div><small class="muted">Previsão</small><div>${data(l.previsao) || '—'}</div></div></div>
      ${l.observacao ? `<p style="margin-top:8px">${h(l.observacao)}</p>` : ''}
      ${l.motivo_cancelamento ? `<div class="erro-box">${h(l.motivo_cancelamento)}</div>` : ''}
      <h3 style="margin-top:12px">Composição</h3><div class="tabela-wrap">${tabelaComposicao(d)}</div>
      <h3 style="margin-top:12px">Insumos ${l.corte_confirmado_em ? `${chip('Corte lançado', 'ok')} <span class="peq muted">${dataHora(l.corte_confirmado_em)} · ${h(l.corte_confirmado_por || '')}</span>` : chip('Corte pendente', 'alerta')}</h3>
      <div class="tabela-wrap">${tabelaInsumos(d)}</div>
      ${emProd && tem('producao') && l.corte_confirmado_em ? `<div class="grade g2" style="margin-top:12px"><label class="campo">Mover para<select id="etapa">${etapas.map(e => `<option value="${h(e.codigo)}" ${e.codigo === l.etapa_codigo ? 'selected' : ''}>${h(e.nome)}</option>`).join('')}</select></label>
        <label class="campo">Observação do movimento<input id="obs-mov" placeholder="Ex.: enviado para facção X"></label></div>` : ''}
      <h3 style="margin-top:12px">Histórico</h3>
      <table><tbody>${d.hist.map(x => `<tr><td>${dataHora(x.em)}</td><td>${h({ CRIADO: 'Criado', CORTE: 'Corte lançado', ETAPA: 'Etapa', CONCLUIDO: 'Concluído', REABERTO: 'Reaberto', CANCELADO: 'Cancelado' }[x.evento] || x.evento)}
        ${x.etapa_codigo ? '· ' + h(d.cad.etapas.find(e => e.codigo === x.etapa_codigo)?.nome || x.etapa_codigo) : ''}</td><td>${h(x.usuario || '')}</td><td>${h(x.observacao || '')}</td></tr>`).join('')}</tbody></table>`
  });
}

function imprimirFicha(d) {
  const l = d.l;
  imprimirHtml(`<div class="doc">
    ${cabecalhoDoc(l.numero, `${data(l.criado_em)} · ${num(l.pecas)} peças`)}
    <table class="info"><tr><td>Modelo</td><td><b>${h(l.modelo_nome)}${l.cor ? ' · ' + h(l.cor) : ''}</b></td><td>Código</td><td>${h(l.modelo_chave)}</td></tr>
      <tr><td>Previsão</td><td>${data(l.previsao) || '—'}</td><td>Pedidos</td><td>${l.pedidos}${l.pecas_estoque ? ` + ${l.pecas_estoque} p/ estoque` : ''}</td></tr></table>
    <h3>Grade para o corte</h3>
    <table><thead><tr>${d.tams.map(s => `<th class="n">${h(d.sk(s).tamanho || s)}</th>`).join('')}<th class="n">Total</th></tr></thead>
      <tbody><tr style="font-size:14pt;font-weight:800">${d.tams.map(s => `<td class="n">${d.tot[s]}</td>`).join('')}<td class="n">${num(l.pecas)}</td></tr></tbody></table>
    <h3>Insumos para o corte (pela estrutura do produto)</h3>
    ${tabelaInsumos(d, true)}
    <h3>Composição por pedido (para separar na embalagem)</h3>
    ${tabelaComposicao(d)}
    ${l.observacao ? `<h3>Observação</h3><p>${h(l.observacao)}</p>` : ''}
    <h3>Etapas</h3>
    <table><thead><tr><th>Etapa</th><th>Entrada</th><th>Saída</th><th>Responsável</th><th class="n">Qtd conferida</th></tr></thead>
      <tbody>${d.cad.etapas.filter(e => e.ativo).map(e => `<tr style="height:9mm"><td>${h(e.nome)}</td><td></td><td></td><td></td><td></td></tr>`).join('')}</tbody></table>
  </div>`, nomeArquivo(['Lote', l.numero, l.modelo_chave, l.modelo_nome, l.cor, num(l.pecas) + ' pc']));
}

export async function imprimirFichaLote(id) { imprimirFicha(await dadosLote(id)); }
