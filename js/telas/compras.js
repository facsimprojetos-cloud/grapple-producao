import { db, tem } from '../app.js';
import { h, num, moeda, data, chip, ler, toast, msgErro, modal, confirmar, pedirTexto, cadastros, hojeISO, qtd, numCampo, autocompletar, imprimirHtml, cabecalhoDoc, nomeArquivo } from '../util.js';

let filtro = { status: 'ABERTA', busca: '' };
let el0 = null;
const SIT = { ABERTA: ['Em aberto', 'alerta'], RECEBIDA: ['Recebida', 'ok'], CANCELADA: ['Cancelada', 'erro'] };

export async function render(el) {
  el0 = el; el.oninput = null;
  let q = db.from('v_compras').select('*').order('criado_em', { ascending: false }).limit(300);
  if (filtro.status) q = q.eq('situacao', filtro.status);
  const lista = await ler(q);
  const b = filtro.busca.toLowerCase();
  const f = lista.filter(c => !b || [c.numero, c.fornecedor_nome, c.nota_fiscal, c.observacao].join(' ').toLowerCase().includes(b));
  const hoje = hojeISO();
  el.innerHTML = `
    <div class="cab"><div><h1>Compras</h1><p>Pedidos de compra de insumos. Ao receber, as quantidades entram no estoque e o custo médio é atualizado.</p></div>
      ${tem('compras') ? '<button class="btn acento" id="nova">+ Nova compra</button>' : ''}</div>
    <div class="filtros">
      <label class="campo">Buscar<input id="busca" value="${h(filtro.busca)}" placeholder="Número, fornecedor, NF…"></label>
      <label class="campo">Situação<select id="st"><option value="">Todas</option>${Object.entries(SIT).map(([k, v]) => `<option value="${k}" ${filtro.status === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></label>
    </div>
    <div class="tabela-wrap"><table><thead><tr><th>Compra</th><th>Fornecedor</th><th>Data</th><th>Previsão</th><th class="n">Itens</th><th class="n">Total</th><th>NF</th><th>Situação</th></tr></thead>
      <tbody>${f.map(c => `<tr data-id="${c.id}" style="cursor:pointer"><td class="forte">${h(c.numero)}</td><td>${h(c.fornecedor_nome || '—')}</td><td>${data(c.data)}</td>
        <td>${data(c.previsao) || ''} ${c.situacao === 'ABERTA' && c.previsao && c.previsao < hoje ? chip('atrasada', 'erro') : ''}</td>
        <td class="n">${c.itens}</td><td class="n">${Number(c.total) ? moeda(c.total) : ''}</td><td>${h(c.nota_fiscal || '')}</td><td>${chip(...SIT[c.situacao])}</td></tr>`).join('')
        || '<tr><td colspan="8" class="vazio">Nenhuma compra.</td></tr>'}</tbody></table></div>`;
  el.querySelector('#busca').onchange = (e) => { filtro.busca = e.target.value; render(el); };
  el.querySelector('#st').onchange = (e) => { filtro.status = e.target.value; render(el); };
  el.querySelector('#nova')?.addEventListener('click', () => abrirCompra(null, null, () => render(el)));
  el.querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = () => detalhe(f.find(c => c.id === tr.dataset.id)));
}

// Editor da compra (nova ou em aberto). preset = {fornecedor_id, itens:[{mp_id, quantidade, valor_unitario}]}
export async function abrirCompra(compra, preset, depois) {
  const cad = await cadastros(db, true);
  const mps = cad.mps.filter(m => m.ativo);
  const un = (id) => cad.unidades.find(u => u.codigo === cad.mpMap.get(id)?.unidade) || { codigo: '', decimais: 2 };
  let itens = compra ? (await ler(db.from('compra_itens').select('*').eq('compra_id', compra.id).order('ordem'))).map(i => ({ mp_id: i.mp_id, quantidade: i.quantidade, valor_unitario: i.valor_unitario ?? '' }))
    : (preset?.itens || []);
  if (!itens.length) itens = [{ mp_id: '', quantidade: '', valor_unitario: '' }];
  const cab = { fornecedor_id: compra?.fornecedor_id || preset?.fornecedor_id || '', fornecedor_nome: compra?.fornecedor_nome || '', data: compra?.data || hojeISO(), previsao: compra?.previsao || '', observacao: compra?.observacao || '' };
  const total = () => itens.reduce((a, i) => a + (Number(String(i.quantidade).replace(',', '.')) || 0) * (Number(String(i.valor_unitario).replace(',', '.')) || 0), 0);
  const linhas = () => itens.map((i, k) => { const u = un(i.mp_id), mp = cad.mpMap.get(i.mp_id);
    return `<tr><td style="min-width:240px"><input data-k="${k}" data-mp value="${h(mp ? mp.codigo + ' · ' + mp.nome : '')}" placeholder="Clique para escolher"></td>
      <td>${h(u.codigo)}</td><td><input data-k="${k}" data-c="quantidade" inputmode="decimal" value="${h(numCampo(i.quantidade))}" style="width:100px;text-align:right"></td>
      <td><input data-k="${k}" data-c="valor_unitario" inputmode="decimal" value="${h(numCampo(i.valor_unitario))}" style="width:100px;text-align:right" placeholder="R$"></td>
      <td class="n" data-tot="${k}">${moeda((Number(String(i.quantidade).replace(',', '.')) || 0) * (Number(String(i.valor_unitario).replace(',', '.')) || 0))}</td>
      <td><button type="button" class="btn peq perigo" data-rem="${k}">×</button></td></tr>`; }).join('');
  const m = modal({
    titulo: compra ? `Compra ${compra.numero}` : 'Nova compra', largo: true,
    corpo: `<div class="grade g4">
        <label class="campo" style="grid-column:span 2">Fornecedor<select id="forn"><option value="">— Digitar nome —</option>${cad.fornecedores.filter(x => x.ativo).map(x => `<option value="${x.id}" ${cab.fornecedor_id === x.id ? 'selected' : ''}>${h(x.nome)}</option>`).join('')}</select>
          <input id="forn-nome" value="${h(cab.fornecedor_nome)}" placeholder="Nome do fornecedor (se não estiver cadastrado)" style="margin-top:4px;${cab.fornecedor_id ? 'display:none' : ''}"></label>
        <label class="campo">Data<input type="date" id="dt" value="${h(cab.data)}"></label>
        <label class="campo">Previsão de entrega<input type="date" id="prev" value="${h(cab.previsao)}"></label>
        <label class="campo" style="grid-column:1/-1">Observação<input id="obs" value="${h(cab.observacao)}"></label></div>
      <div class="tabela-wrap" style="margin-top:10px"><table><thead><tr><th>Matéria-prima</th><th>Un.</th><th>Quantidade</th><th>Valor unit.</th><th class="n">Total</th><th></th></tr></thead>
        <tbody id="linhas">${linhas()}</tbody><tfoot><tr><th colspan="4"><button type="button" class="btn peq" id="add">+ Item</button></th><th class="n" id="tot">${moeda(total())}</th><th></th></tr></tfoot></table></div>
      <p class="peq muted">A quantidade é sempre na unidade da matéria-prima (a mesma da estrutura e da baixa no estoque).</p>`,
    botoes: [{ texto: 'Cancelar' }, { texto: 'Salvar compra', classe: 'pri', acao: async (el) => {
      const validos = itens.filter(i => i.mp_id);
      if (!validos.length) { toast('Inclua pelo menos uma matéria-prima.', 'erro'); return false; }
      const p = { id: compra?.id, fornecedor_id: el.querySelector('#forn').value, fornecedor_nome: el.querySelector('#forn-nome').value,
        data: el.querySelector('#dt').value, previsao: el.querySelector('#prev').value, observacao: el.querySelector('#obs').value, itens: validos };
      const { error } = await db.rpc('compra_salvar', { p });
      if (error) { toast(msgErro(error), 'erro'); return false; }
      toast('Compra salva.', 'ok'); depois && depois();
    } }]
  });
  const el = m.el;
  const redesenhar = () => { el.querySelector('#linhas').innerHTML = linhas(); ligar(); el.querySelector('#tot').textContent = moeda(total()); };
  const ligar = () => {
    el.querySelectorAll('[data-mp]').forEach(inp => autocompletar(inp,
      () => mps.map(x => ({ valor: x.codigo + ' · ' + x.nome, rotulo: x.codigo + ' · ' + x.nome, sub: [x.unidade, x.categoria].filter(Boolean).join(' · '), x })),
      (o) => { const k = +inp.dataset.k; itens[k].mp_id = o.x.id; if (!itens[k].valor_unitario && Number(o.x.custo_medio)) itens[k].valor_unitario = Number(o.x.custo_medio); redesenhar(); }));
    el.querySelectorAll('[data-rem]').forEach(b => b.onclick = () => { itens.splice(+b.dataset.rem, 1); if (!itens.length) itens.push({ mp_id: '', quantidade: '', valor_unitario: '' }); redesenhar(); });
  };
  ligar();
  el.querySelector('#add').onclick = () => { itens.push({ mp_id: '', quantidade: '', valor_unitario: '' }); redesenhar(); };
  el.querySelector('#forn').onchange = (e) => { el.querySelector('#forn-nome').style.display = e.target.value ? 'none' : ''; };
  el.addEventListener('input', (e) => {
    const x = e.target; if (x.dataset.c === undefined) return;
    itens[+x.dataset.k][x.dataset.c] = x.value;
    const i = itens[+x.dataset.k];
    el.querySelector(`[data-tot="${x.dataset.k}"]`).textContent = moeda((Number(String(i.quantidade).replace(',', '.')) || 0) * (Number(String(i.valor_unitario).replace(',', '.')) || 0));
    el.querySelector('#tot').textContent = moeda(total());
  });
}

async function detalhe(c) {
  const [itens, cad] = await Promise.all([ler(db.from('compra_itens').select('*').eq('compra_id', c.id).order('ordem')), cadastros(db, true)]);
  const mp = (id) => cad.mpMap.get(id) || {};
  const dec = (id) => cad.unidades.find(u => u.codigo === mp(id).unidade)?.decimais ?? 2;
  const aberta = c.situacao === 'ABERTA', pode = tem('compras');
  const botoes = [{ texto: 'Fechar' }, { texto: 'Imprimir', acao: () => { imprimir(c, itens, mp, dec); return false; } }];
  if (aberta && pode) {
    botoes.push({ texto: 'Cancelar compra', classe: 'perigo', acao: async () => {
      const m = await pedirTexto('Cancelar compra', `Cancelar a compra <b>${h(c.numero)}</b>?`, { botao: 'Cancelar compra' });
      if (!m) return false;
      const { error } = await db.rpc('compra_cancelar', { p_id: c.id, p_motivo: m });
      if (error) { toast(msgErro(error), 'erro'); return false; }
      toast('Compra cancelada.', 'ok'); render(el0);
    } });
    botoes.push({ texto: 'Editar', acao: (el, fechar) => { fechar(); abrirCompra(c, null, () => render(el0)); return false; } });
    botoes.push({ texto: 'Receber', classe: 'pri', acao: (el, fechar) => { fechar(); receber(c, itens, mp, dec); return false; } });
  }
  modal({
    titulo: `Compra ${c.numero}`, largo: true, botoes,
    corpo: `<div class="grade g4"><div><small class="muted">Fornecedor</small><div class="forte">${h(c.fornecedor_nome || '—')}</div></div>
        <div><small class="muted">Data</small><div>${data(c.data)}</div></div><div><small class="muted">Previsão</small><div>${data(c.previsao) || '—'}</div></div>
        <div><small class="muted">Situação</small><div>${chip(...SIT[c.situacao])} ${c.nota_fiscal ? 'NF ' + h(c.nota_fiscal) : ''}</div></div></div>
      ${c.motivo_cancelamento ? `<div class="erro-box" style="margin-top:8px">${h(c.motivo_cancelamento)}</div>` : ''}
      <div class="tabela-wrap" style="margin-top:10px"><table><thead><tr><th>Código</th><th>Matéria-prima</th><th>Un.</th><th class="n">Pedido</th><th class="n">Recebido</th><th class="n">Valor unit.</th><th class="n">Total</th></tr></thead>
      <tbody>${itens.map(i => `<tr><td>${h(mp(i.mp_id).codigo || '')}</td><td>${h(mp(i.mp_id).nome || '')}</td><td>${h(mp(i.mp_id).unidade || '')}</td>
        <td class="n">${qtd(i.quantidade, dec(i.mp_id))}</td><td class="n">${i.quantidade_recebida != null ? qtd(i.quantidade_recebida, dec(i.mp_id)) : ''}</td>
        <td class="n">${i.valor_unitario != null ? moeda(i.valor_unitario) : ''}</td><td class="n">${moeda((i.quantidade_recebida ?? i.quantidade) * (i.valor_unitario || 0))}</td></tr>`).join('')}</tbody>
      <tfoot><tr><th colspan="6">Total</th><th class="n">${moeda(c.total)}</th></tr></tfoot></table></div>
      ${c.observacao ? `<p>${h(c.observacao)}</p>` : ''}`
  });
}

function receber(c, itens, mp, dec) {
  modal({
    titulo: `Receber compra ${c.numero}`, largo: true,
    corpo: `<p>Confira o que chegou. As quantidades recebidas entram no estoque (na unidade da matéria-prima). Deixe 0 no que não veio.</p>
      <div class="grade g3"><label class="campo">Nota fiscal<input id="nf"></label></div>
      <div class="tabela-wrap" style="margin-top:10px"><table><thead><tr><th>Matéria-prima</th><th>Un.</th><th class="n">Pedido</th><th>Recebido</th><th>Valor unit.</th></tr></thead>
      <tbody>${itens.map(i => `<tr><td>${h(mp(i.mp_id).codigo)} · ${h(mp(i.mp_id).nome)}</td><td>${h(mp(i.mp_id).unidade)}</td><td class="n">${qtd(i.quantidade, dec(i.mp_id))}</td>
        <td><input data-rec="${i.id}" value="${numCampo(i.quantidade)}" inputmode="decimal" style="width:110px;text-align:right"></td>
        <td><input data-vu="${i.id}" value="${numCampo(i.valor_unitario)}" inputmode="decimal" style="width:110px;text-align:right"></td></tr>`).join('')}</tbody></table></div>`,
    botoes: [{ texto: 'Cancelar' }, { texto: 'Confirmar recebimento', classe: 'pri', acao: async (el) => {
      const p = itens.map(i => ({ item_id: i.id, quantidade_recebida: el.querySelector(`[data-rec="${i.id}"]`).value, valor_unitario: el.querySelector(`[data-vu="${i.id}"]`).value }));
      if (!await confirmar('Receber', `Dar entrada no estoque dos itens da compra <b>${h(c.numero)}</b>?`, 'Dar entrada')) return false;
      const { error } = await db.rpc('compra_receber', { p_id: c.id, p_itens: p, p_nota_fiscal: el.querySelector('#nf').value });
      if (error) { toast(msgErro(error), 'erro'); return false; }
      toast('Compra recebida. Estoque atualizado.', 'ok'); render(el0);
    } }]
  });
}

function imprimir(c, itens, mp, dec) {
  imprimirHtml(`<div class="doc">${cabecalhoDoc('PEDIDO DE COMPRA ' + c.numero, data(c.data))}
    <table class="info"><tr><td>Fornecedor</td><td><b>${h(c.fornecedor_nome || '—')}</b></td><td>Previsão</td><td>${data(c.previsao) || '—'}</td></tr></table>
    <table><thead><tr><th>Código</th><th>Matéria-prima</th><th>Un.</th><th class="n">Quantidade</th><th class="n">Valor unit.</th><th class="n">Total</th></tr></thead>
      <tbody>${itens.map(i => `<tr><td>${h(mp(i.mp_id).codigo)}</td><td>${h(mp(i.mp_id).nome)}</td><td>${h(mp(i.mp_id).unidade)}</td><td class="n">${qtd(i.quantidade, dec(i.mp_id))}</td>
        <td class="n">${i.valor_unitario != null ? moeda(i.valor_unitario) : ''}</td><td class="n">${moeda(i.quantidade * (i.valor_unitario || 0))}</td></tr>`).join('')}</tbody>
      <tfoot><tr><th colspan="5">Total</th><th class="n">${moeda(itens.reduce((a, i) => a + i.quantidade * (i.valor_unitario || 0), 0))}</th></tr></tfoot></table>
    ${c.observacao ? `<h3>Observação</h3><p>${h(c.observacao)}</p>` : ''}</div>`, nomeArquivo(['Compra', c.numero, c.fornecedor_nome]));
}
