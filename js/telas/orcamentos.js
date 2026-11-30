import { db, tem } from '../app.js';
import { EMPRESA_PDF } from '../config.js';
import {
  h, num, moeda, data, chip, ler, toast, msgErro, confirmar, pedirTexto, hojeISO, cadastros, limparCache, modal,
  PERSONALIZACOES, NOME_PERS, STATUS_ORC, imprimirHtml, cabecalhoDoc, autocompletar, nomeArquivo
} from '../util.js';

const COLS = [
  { st: 'ELABORACAO', nome: 'Em elaboração' }, { st: 'ENVIADO', nome: 'Enviado · aguardando' },
  { st: 'APROVADO', nome: 'Aprovado' }, { st: 'PEDIDO', nome: 'Virou pedido' },
];
const COL_PERDIDOS = { st: 'RECUSADO', nome: 'Recusados / cancelados' };
let filtro = { busca: '', tipo: '', perdidos: false };
let el0 = null;
let reg = null;      // orçamento aberto no editor
let sujo = false;
let cad = null;

// ---------- Quadro ----------
export async function render(el) {
  el0 = el; el.oninput = null; el.onchange = null;
  if (reg) return editor();
  let q = db.from('v_orcamentos').select('*').order('criado_em', { ascending: false }).limit(500);
  if (!filtro.perdidos) q = q.not('status', 'in', '(RECUSADO,CANCELADO)');
  const lista = await ler(q);
  const pode = tem('comercial');
  const b = filtro.busca.toLowerCase();
  const f = lista.filter(o => (!filtro.tipo || o.tipo === filtro.tipo) &&
    (!b || [o.numero, o.cliente_nome, o.vendedor, o.pedido_numero].join(' ').toLowerCase().includes(b)));
  const cols = filtro.perdidos ? [...COLS, COL_PERDIDOS] : COLS;
  el.innerHTML = `
    <div class="cab"><div><h1>Orçamentos</h1><p>Arraste o cartão para a próxima coluna ou use "Mover para…". Clique para abrir.</p></div>
      ${pode ? '<div class="acoes"><button class="btn acento" id="novo-cli">+ Orçamento para cliente</button><button class="btn" id="novo-est">+ Produção para estoque</button></div>' : ''}</div>
    <div class="filtros">
      <label class="campo">Buscar<input id="busca" value="${h(filtro.busca)}" placeholder="Cliente, número, vendedor…"></label>
      <label class="campo">Tipo<select id="tipo"><option value="">Todos</option><option value="CLIENTE" ${filtro.tipo === 'CLIENTE' ? 'selected' : ''}>Clientes (personalizado)</option><option value="ESTOQUE" ${filtro.tipo === 'ESTOQUE' ? 'selected' : ''}>Estoque da loja</option></select></label>
      <label class="campo" style="justify-content:flex-end"><span><input type="checkbox" id="perdidos" ${filtro.perdidos ? 'checked' : ''} style="width:auto;min-height:0"> Mostrar recusados e cancelados</span></label>
    </div>
    <div class="kanban">${cols.map(c => {
      let cards = f.filter(o => c.st === 'RECUSADO' ? ['RECUSADO', 'CANCELADO'].includes(o.status) : o.status === c.st);
      const soma = cards.reduce((a, o) => a + Number(o.total), 0), n = cards.length;
      if (c.st === 'PEDIDO') cards = cards.slice(0, 20);
      const movel = !['PEDIDO', 'RECUSADO'].includes(c.st) && pode;
      return `<section class="kcol" data-col="${c.st}"><div class="kcol-cab">${c.nome}<small>${n} · ${moeda(soma)}</small></div>
        ${cards.map(o => `<article class="kcard ${movel ? 'arrasta' : ''} ${o.status === 'APROVADO' ? 'pronto' : ''}" data-id="${o.id}" draggable="${movel}">
          <div class="t"><span>${h(o.cliente_nome)}</span>${o.tipo === 'ESTOQUE' ? chip('Estoque', 'info') : ''}</div>
          <div class="d">${h(o.numero)} · rev. ${o.revisao}${o.pedido_numero ? ' · ' + h(o.pedido_numero) : ''}</div>
          <div class="t" style="margin-top:4px"><span class="q">${moeda(o.total)}</span><span class="d">${num(o.pecas)} pç · ${data(o.data)}</span></div>
          ${o.vendedor ? `<div class="d">${h(o.vendedor)}</div>` : ''}
          ${o.vencido ? `<div class="d">${chip('Validade vencida', 'erro')}</div>` : ''}
          ${o.tipo === 'CLIENTE' && ['ELABORACAO', 'ENVIADO', 'APROVADO'].includes(o.status) && !o.pdf_atualizado ? `<div class="d">${chip('PDF desatualizado', 'alerta')}</div>` : ''}
          ${['RECUSADO', 'CANCELADO'].includes(o.status) ? `<div class="d">${chip(STATUS_ORC[o.status], 'erro')} ${h(o.motivo_recusa || '')}</div>` : ''}
          ${movel ? `<select class="inp" data-mover="${o.id}" style="margin-top:6px;min-height:32px;padding:4px"><option value="">Mover para…</option>
            ${COLS.filter(x => x.st !== c.st && x.st !== 'PEDIDO').map(x => `<option value="${x.st}">${x.nome}</option>`).join('')}<option value="RECUSADO">Recusado pelo cliente</option></select>` : ''}
        </article>`).join('') || '<div class="kvazio">Nenhum orçamento</div>'}</section>`;
    }).join('')}</div>`;

  el.querySelector('#busca').onchange = (e) => { filtro.busca = e.target.value; render(el); };
  el.querySelector('#tipo').onchange = (e) => { filtro.tipo = e.target.value; render(el); };
  el.querySelector('#perdidos').onchange = (e) => { filtro.perdidos = e.target.checked; render(el); };
  el.querySelector('#novo-cli')?.addEventListener('click', () => abrir(null, 'CLIENTE'));
  el.querySelector('#novo-est')?.addEventListener('click', () => abrir(null, 'ESTOQUE'));
  el.querySelectorAll('.kcard').forEach(k => {
    k.onclick = (e) => { if (!e.target.closest('select')) abrir(k.dataset.id); };
    k.ondragstart = (e) => e.dataTransfer.setData('text/plain', k.dataset.id);
  });
  el.querySelectorAll('.kcol').forEach(col => {
    col.ondragover = (e) => { if (!['PEDIDO', 'RECUSADO'].includes(col.dataset.col)) { e.preventDefault(); col.classList.add('over'); } };
    col.ondragleave = () => col.classList.remove('over');
    col.ondrop = (e) => { e.preventDefault(); col.classList.remove('over'); mover(e.dataTransfer.getData('text/plain'), col.dataset.col); };
  });
  el.querySelectorAll('[data-mover]').forEach(s => s.onchange = () => s.value && mover(s.dataset.mover, s.value));
}

async function mover(id, st) {
  let motivo = null;
  if (st === 'RECUSADO') {
    motivo = await pedirTexto('Orçamento recusado', 'Por que o cliente recusou? Isso ajuda a entender o que não vira pedido.', { rotulo: 'Motivo (preço, prazo, desistiu…)', botao: 'Marcar como recusado' });
    if (!motivo) return render(el0);
  }
  const { error } = await db.rpc('orcamento_mover', { p_id: id, p_status: st, p_motivo: motivo });
  if (error) toast(msgErro(error), 'erro'); else toast('Orçamento movido.', 'ok');
  if (reg) return abrir(reg.id);
  render(el0);
}

// ---------- Editor ----------
function itemVazio(tipo = 'PRODUTO') {
  return { tipo, produto_id: null, referencia: '', descricao: tipo === 'FRETE' ? 'Frete' : '', tecido: '', cor: '', quantidade: 1,
    valor_unitario: 0, observacao: '', grade: [], personalizacoes: [], _grupo: '', _precoTam: false };
}

async function abrir(id, tipo = 'CLIENTE') {
  cad = await cadastros(db, true);
  if (!id) {
    reg = { id: null, numero: '', tipo, status: 'ELABORACAO', revisao: 0, cliente_id: null, cliente_nome: tipo === 'ESTOQUE' ? 'Estoque da loja' : '',
      data: hojeISO(), vendedor: '', forma_pagamento: '', parcelas: '', prazo_dias_uteis: 30, previsao_entrega: '', validade_dias: 15,
      desconto: 0, observacoes: '', observacoes_internas: '', itens: [itemVazio()] };
    sujo = true;
  } else {
    const [[o], itens] = await Promise.all([
      ler(db.from('v_orcamentos').select('*').eq('id', id)),
      ler(db.from('orcamento_itens').select('*').eq('orcamento_id', id).order('ordem')),
    ]);
    const ids = itens.map(i => i.id);
    const [grade, pers] = ids.length ? await Promise.all([
      ler(db.from('orcamento_item_grade').select('*').in('item_id', ids).order('ordem')),
      ler(db.from('orcamento_item_personalizacoes').select('*').in('item_id', ids).order('ordem')),
    ]) : [[], []];
    reg = { ...o, itens: itens.map(i => {
      const g = grade.filter(x => x.item_id === i.id);
      return { ...i, grade: g.map(x => ({ tamanho: x.tamanho, quantidade: x.quantidade, valor_unitario: x.valor_unitario ?? '' })),
        personalizacoes: pers.filter(x => x.item_id === i.id), _grupo: grupoDe(g[0]?.tamanho), _precoTam: g.some(x => x.valor_unitario != null) };
    }) };
    sujo = false;
  }
  editor();
}

const travado = () => ['PEDIDO', 'CANCELADO'].includes(reg.status) || !tem('comercial');
const grupos = () => [...new Set(cad.tamanhos.map(t => t.grupo))];
const grupoDe = (tam) => cad.tamanhos.find(t => t.codigo === tam)?.grupo || '';
const adicional = (it) => it.personalizacoes.reduce((a, p) => a + (+String(p.valor_adicional ?? '').replace(',', '.') || 0), 0);
const n = (v) => +String(v ?? '').replace(',', '.') || 0;

function qtdItem(it) {
  if (it.tipo === 'PRODUTO' && it.grade.some(g => n(g.quantidade) > 0)) return it.grade.reduce((a, g) => a + (n(g.quantidade) > 0 ? Math.trunc(n(g.quantidade)) : 0), 0);
  return Math.trunc(n(it.quantidade));
}
function totalItem(it) {
  const temGrade = it.tipo === 'PRODUTO' && it.grade.some(g => n(g.quantidade) > 0);
  const base = temGrade ? it.grade.reduce((a, g) => a + (n(g.quantidade) > 0 ? Math.trunc(n(g.quantidade)) * (g.valor_unitario !== '' && g.valor_unitario != null ? n(g.valor_unitario) : n(it.valor_unitario)) : 0), 0)
    : qtdItem(it) * n(it.valor_unitario);
  return base + qtdItem(it) * (it.tipo === 'PRODUTO' ? adicional(it) : 0);
}
function totais() {
  const sub = reg.itens.reduce((a, it) => a + totalItem(it), 0);
  const frete = reg.itens.filter(it => it.tipo === 'FRETE').reduce((a, it) => a + totalItem(it), 0);
  const pecas = reg.itens.filter(it => it.tipo === 'PRODUTO').reduce((a, it) => a + qtdItem(it), 0);
  return { sub, frete, pecas, t: sub - n(reg.desconto) };
}
function textoGrade(it) {
  return it.grade.filter(g => n(g.quantidade) > 0).map(g => `${g.tamanho}: ${Math.trunc(n(g.quantidade))}`).join(' · ');
}

function campoItem(i, k, rot, opts = {}) {
  const v = reg.itens[i][k] ?? '';
  return `<label class="campo" ${opts.span ? `style="grid-column:span ${opts.span}"` : ''}>${rot}<input data-i="${i}" data-k="${k}" value="${h(v)}" ${opts.type ? `type="${opts.type}" step="any" min="0"` : ''} ${opts.ph ? `placeholder="${h(opts.ph)}"` : ''}></label>`;
}

function htmlGrade(it, i) {
  const grupo = it._grupo || grupoDe(it.grade[0]?.tamanho) || grupos()[0];
  const doGrupo = cad.tamanhos.filter(t => t.grupo === grupo).map(t => t.codigo);
  const extras = it.grade.filter(g => !doGrupo.includes(g.tamanho)).map(g => g.tamanho);
  const tams = [...doGrupo, ...extras];
  const g = (t) => it.grade.find(x => x.tamanho === t) || {};
  return `<div style="margin-top:12px"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <b>Grade de tamanhos</b>
      <select class="inp" data-i="${i}" data-grupo style="width:auto;min-height:32px;padding:3px 8px">${grupos().map(x => `<option ${x === grupo ? 'selected' : ''}>${h(x)}</option>`).join('')}</select>
      <label class="peq"><input type="checkbox" data-i="${i}" data-precotam ${it._precoTam ? 'checked' : ''}> Preço diferente por tamanho</label>
      <span class="muted peq">${num(qtdItem(it))} peça(s)</span></div>
    <div class="grade-tam">${tams.map(t => `<div class="gt ${n(g(t).quantidade) > 0 ? 'tem' : ''}"><b>${h(t)}</b>
      <input data-i="${i}" data-tam="${h(t)}" inputmode="numeric" value="${h(g(t).quantidade ?? '')}" placeholder="0">
      ${it._precoTam ? `<input class="preco" data-i="${i}" data-tampreco="${h(t)}" inputmode="decimal" value="${h(g(t).valor_unitario ?? '')}" placeholder="${h(String(it.valor_unitario || 'R$'))}" title="Preço deste tamanho (vazio = preço do item)">` : ''}
    </div>`).join('')}</div></div>`;
}

function htmlPers(it, i) {
  return `<div style="margin-top:12px"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <b>Personalizações</b><button class="btn peq" data-add-pers="${i}">+ Personalização</button></div>
    ${it.personalizacoes.length ? `<div class="tabela-wrap" style="margin-top:6px"><table><thead><tr><th>Tipo</th><th>Posição</th><th>Descrição / arte</th><th>+ R$ por peça</th><th></th></tr></thead>
      <tbody>${it.personalizacoes.map((p, j) => `<tr>
        <td><select class="inp" data-i="${i}" data-p="${j}" data-pk="tipo" style="min-height:32px;padding:3px">${PERSONALIZACOES.map(x => `<option value="${x}" ${p.tipo === x ? 'selected' : ''}>${NOME_PERS[x]}</option>`).join('')}</select></td>
        <td><input data-i="${i}" data-p="${j}" data-pk="posicao" value="${h(p.posicao || '')}" placeholder="Costas, peito, ombro…" list="dl-posicoes"></td>
        <td><input data-i="${i}" data-p="${j}" data-pk="descricao" value="${h(p.descricao || '')}" placeholder="Logo da academia, nome…" style="min-width:180px"></td>
        <td><input data-i="${i}" data-p="${j}" data-pk="valor_adicional" inputmode="decimal" value="${h(p.valor_adicional ?? '')}" style="width:90px"></td>
        <td><button class="btn peq perigo" data-rem-pers="${i}:${j}">×</button></td></tr>`).join('')}</tbody></table></div>`
      : '<p class="muted peq">Bordado, patch, silk, sublimação… com a posição e o valor a mais por peça (se cobrar à parte).</p>'}</div>`;
}

function htmlItem(it, i) {
  const pr = it.tipo === 'PRODUTO';
  const temGrade = pr && it.grade.some(g => n(g.quantidade) > 0);
  return `<article class="item-orc" data-item="${i}">
    <div class="io-cab"><b>Item ${i + 1}</b>
      <div class="acoes"><select class="inp" data-i="${i}" data-k="tipo" style="min-height:34px;padding:4px 8px;width:auto">${['PRODUTO', 'SERVICO', 'FRETE'].map(t => `<option ${it.tipo === t ? 'selected' : ''} value="${t}">${t === 'SERVICO' ? 'Serviço' : t === 'FRETE' ? 'Frete' : 'Produto'}</option>`).join('')}</select>
        ${pr ? `<button class="btn peq" data-dup-item="${i}" title="Copia o item com grade e personalizações (ex.: mesmo kimono em outra cor)">Duplicar</button>` : ''}
        <button class="btn peq perigo" data-rem-item="${i}">Remover</button></div></div>
    <div class="io-corpo">
      <div class="grade g4">
        ${pr ? `<label class="campo" style="grid-column:span 2">Produto cadastrado<input data-i="${i}" data-prod placeholder="Clique para escolher" value="${h(it.referencia ? it.referencia + ' · ' + it.descricao : '')}"></label>` : ''}
        ${pr ? campoItem(i, 'referencia', 'Referência') : ''}
        ${campoItem(i, 'descricao', 'Descrição *', { span: pr ? 1 : 2 })}
        ${pr ? campoItem(i, 'tecido', 'Tecido') : ''}
        ${pr ? campoItem(i, 'cor', 'Cor') : ''}
        ${!temGrade ? `<label class="campo">Quantidade${pr ? ' <small class="muted">(ou use a grade)</small>' : ''}<input data-i="${i}" data-k="quantidade" type="number" min="1" step="1" value="${h(it.quantidade)}"></label>` : ''}
        ${campoItem(i, 'valor_unitario', pr ? 'Preço por peça (R$)' : 'Valor unitário (R$)', { type: 'number' })}
      </div>
      ${pr ? htmlGrade(it, i) + htmlPers(it, i) : ''}
      ${it.tipo !== 'FRETE' ? `<label class="campo" style="margin-top:10px">Observação do item (sai no PDF e no pedido)<input data-i="${i}" data-k="observacao" value="${h(it.observacao || '')}" placeholder="Ex.: faixa de cor por graduação, nome bordado em cada peça…"></label>` : ''}
      <div style="text-align:right;margin-top:8px" class="forte" data-tot-item="${i}">${pr && adicional(it) ? `<span class="muted peq">inclui ${moeda(adicional(it))}/pç de personalização · </span>` : ''}${moeda(totalItem(it))}</div>
    </div></article>`;
}

function editor() {
  const el = el0, tr = travado(), o = reg, est = o.tipo === 'ESTOQUE';
  const cab = (k, rot, tipo = 'text', extra = '') => `<label class="campo">${rot}<input data-cab="${k}" type="${tipo}" value="${h(o[k] ?? '')}" ${extra}></label>`;
  const { sub, t, pecas } = totais();
  const stNome = STATUS_ORC[o.status] || o.status;
  el.innerHTML = `
    <div class="cab"><div><h1>${o.id ? (est ? 'Produção para estoque ' : 'Orçamento ') + h(o.numero) : est ? 'Nova produção para estoque' : 'Novo orçamento'}</h1>
      <p>${o.id ? `${chip(stNome, o.status === 'APROVADO' ? 'ok' : ['RECUSADO', 'CANCELADO'].includes(o.status) ? 'erro' : 'info')} · revisão ${o.revisao}
        ${!est ? (o.pdf_atualizado ? ' · PDF em dia' : ' · ' + chip('PDF desatualizado', 'alerta')) : ''}${o.pedido_numero ? ' · Pedido ' + h(o.pedido_numero) : ''}
        ${o.motivo_recusa ? ' · Motivo: ' + h(o.motivo_recusa) : ''}` : 'Preencha e salve.'}</p></div>
      <button class="btn" id="voltar">← Voltar ao quadro</button></div>
    <fieldset ${tr ? 'disabled' : ''} style="border:0;padding:0;margin:0">
    <div class="card">
      <div style="margin-bottom:12px" class="tipo-orc"><button type="button" data-tipo="CLIENTE" class="${!est ? 'ativo' : ''}">Cliente (personalizado)</button><button type="button" data-tipo="ESTOQUE" class="${est ? 'ativo' : ''}">Estoque da loja</button></div>
      <div class="grade g4">
      ${est ? `<label class="campo" style="grid-column:span 2">Destino / coleção<input data-cab="cliente_nome" value="${h(o.cliente_nome || '')}" placeholder="Estoque da loja"></label>`
        : `<div class="campo" style="grid-column:span 2">Cliente *<div style="display:flex;gap:6px;margin-top:4px"><input class="inp" data-cab="cliente_nome" value="${h(o.cliente_nome || '')}" placeholder="Clique para escolher ou digite para buscar" style="margin:0"><button type="button" class="btn" id="novo-cli" title="Cadastrar cliente novo">+ Novo</button></div>
        ${o.cliente_id ? '<small class="muted">Cliente do cadastro</small>' : o.cliente_nome ? '<small style="color:var(--alerta)">Nome livre (não está no cadastro). Use "+ Novo" para cadastrar.</small>' : ''}</div>`}
      ${cab('data', 'Data', 'date')}
      ${!est ? cab('validade_dias', 'Validade (dias)', 'number', 'min="0"') : ''}
      ${!est ? cab('vendedor', 'Vendedor') : ''}
      ${!est ? cab('forma_pagamento', 'Forma de pagamento') : ''}
      ${!est ? cab('parcelas', 'Parcelas', 'number', 'min="0"') : ''}
      ${cab('prazo_dias_uteis', 'Prazo (dias úteis)', 'number', 'min="0"')}
      ${cab('previsao_entrega', 'Previsão de entrega', 'date')}
      ${!est ? cab('desconto', 'Desconto (R$)', 'number', 'min="0" step="0.01"') : ''}
      ${!est ? `<label class="campo" style="grid-column:1/-1">Observações e condições para o cliente (saem no PDF)<textarea data-cab="observacoes" class="inp">${h(o.observacoes || '')}</textarea></label>` : ''}
      <label class="campo" style="grid-column:1/-1">Observações internas (não saem no PDF)<textarea data-cab="observacoes_internas" class="inp">${h(o.observacoes_internas || '')}</textarea></label>
    </div></div>
    <div class="cab"><h2>Produtos e serviços</h2><div class="acoes">
      <button class="btn" data-add="PRODUTO">+ Produto</button><button class="btn" data-add="SERVICO">+ Serviço</button>${!est ? '<button class="btn" data-add="FRETE">+ Frete</button>' : ''}</div></div>
    <div id="itens">${o.itens.map(htmlItem).join('')}</div>
    <datalist id="dl-posicoes">${['Costas', 'Peito esquerdo', 'Peito direito', 'Ombro esquerdo', 'Ombro direito', 'Manga', 'Calça (coxa)', 'Gola', 'Faixa'].map(x => `<option value="${x}">`).join('')}</datalist>
    </fieldset>
    <div class="total-barra"><div><span class="muted peq" id="pecas">${num(pecas)} peça(s)</span> · ${!est && n(o.desconto) ? `Subtotal <span id="sub">${moeda(sub)}</span> · ` : ''}Total <b id="tot">${moeda(t)}</b></div>
      <div class="acoes">
        ${!tr ? `<button class="btn pri" id="salvar">${sujo ? 'Salvar' : 'Salvo'}</button>` : ''}
        ${o.id ? `<button class="btn" id="pdf">${est ? 'Imprimir resumo' : 'Gerar PDF'}</button>` : ''}
        ${o.id && !tr && !est && o.status === 'ELABORACAO' ? '<button class="btn" id="enviado">Marcar como enviado</button>' : ''}
        ${o.id && !tr && !['APROVADO', 'RECUSADO'].includes(o.status) ? `<button class="btn" id="aprovar">${est ? 'Aprovar produção' : 'Registrar aprovação'}</button>` : ''}
        ${o.id && !tr && o.status === 'APROVADO' ? '<button class="btn acento" id="pedido">Virar pedido</button>' : ''}
        ${o.id && !tr && o.status === 'RECUSADO' ? '<button class="btn" id="reabrir">Reabrir negociação</button>' : ''}
        ${o.id && tem('comercial') ? '<button class="btn" id="duplicar" title="Cria um orçamento novo com os mesmos itens">Duplicar</button>' : ''}
        ${o.id && !tr && !est && o.status !== 'RECUSADO' ? '<button class="btn perigo" id="recusar">Recusado</button>' : ''}
        ${o.id && !tr ? '<button class="btn perigo" id="cancelar">Cancelar</button>' : ''}
      </div></div>`;

  el.querySelector('#voltar').onclick = async () => {
    if (sujo && !tr && !await confirmar('Sair sem salvar?', 'Há alterações não salvas neste orçamento.', 'Sair sem salvar', 'perigo')) return;
    reg = null; render(el);
  };
  ligarSaida();
  if (tr) return;

  el.oninput = aoDigitar;
  el.onchange = aoMudar;
  el.querySelectorAll('[data-tipo]').forEach(b => b.onclick = () => {
    if (reg.tipo === b.dataset.tipo) return;
    reg.tipo = b.dataset.tipo;
    if (reg.tipo === 'ESTOQUE') { reg.cliente_id = null; reg.cliente_nome = 'Estoque da loja'; reg.itens = reg.itens.filter(it => it.tipo !== 'FRETE'); if (!reg.itens.length) reg.itens.push(itemVazio()); }
    else if (reg.cliente_nome === 'Estoque da loja') reg.cliente_nome = '';
    marcar(); editor();
  });
  el.querySelectorAll('[data-add]').forEach(b => b.onclick = () => { reg.itens.push(itemVazio(b.dataset.add)); marcar(); editor(); });
  el.querySelectorAll('[data-dup-item]').forEach(b => b.onclick = () => {
    const i = +b.dataset.dupItem;
    const copia = JSON.parse(JSON.stringify({ ...reg.itens[i], id: undefined }));
    copia.personalizacoes.forEach(p => { delete p.id; delete p.item_id; });
    reg.itens.splice(i + 1, 0, copia);
    toast('Item duplicado com grade e personalizações. Troque a cor ou o produto na cópia.', 'ok');
    marcar(); editor();
  });
  el.querySelectorAll('[data-rem-item]').forEach(b => b.onclick = () => { reg.itens.splice(+b.dataset.remItem, 1); marcar(); editor(); });
  el.querySelectorAll('[data-add-pers]').forEach(b => b.onclick = () => { reg.itens[+b.dataset.addPers].personalizacoes.push({ tipo: 'BORDADO', posicao: '', descricao: '', valor_adicional: '' }); marcar(); editor(); });
  el.querySelectorAll('[data-rem-pers]').forEach(b => b.onclick = () => { const [i, j] = b.dataset.remPers.split(':').map(Number); reg.itens[i].personalizacoes.splice(j, 1); marcar(); editor(); });
  el.querySelector('#salvar').onclick = salvar;
  el.querySelector('#novo-cli')?.addEventListener('click', novoCliente);
  ligarListas();
}

function aplicarProduto(i, p) {
  const it = reg.itens[i];
  it.produto_id = p.id; it.referencia = p.referencia; it.descricao = p.nome;
  if (p.preco_venda != null && !n(it.valor_unitario)) it.valor_unitario = p.preco_venda;
  if (p.tecido_base && !it.tecido) it.tecido = p.tecido_base;
  if (p.grupo_tamanho && !it.grade.length) it._grupo = p.grupo_tamanho;
  marcar(); editor();
}

function ligarListas() {
  const el = el0, simples = (lista) => () => lista.map(v => ({ valor: v, rotulo: v }));
  autocompletar(el.querySelector('#novo-cli') ? el.querySelector('[data-cab="cliente_nome"]') : null,
    () => cad.clientes.filter(c => c.ativo).map(c => ({ valor: c.nome, rotulo: c.nome, sub: [c.razao_social, c.documento, c.cidade].filter(Boolean).join(' · '), id: c.id })),
    (c) => { reg.cliente_nome = c.valor; reg.cliente_id = c.id; marcar(); editor(); });
  autocompletar(el.querySelector('[data-cab="vendedor"]'), simples(cad.vendedores.map(v => v.nome)), (x) => { reg.vendedor = x.valor; marcar(); });
  autocompletar(el.querySelector('[data-cab="forma_pagamento"]'), simples(cad.formas.map(v => v.nome)), (x) => { reg.forma_pagamento = x.valor; marcar(); });
  el.querySelectorAll('[data-prod]').forEach(inp => autocompletar(inp,
    () => cad.produtos.filter(p => p.ativo).map(p => ({ valor: p.referencia + ' · ' + p.nome, rotulo: p.referencia + ' · ' + p.nome, sub: [p.categoria, p.preco_venda != null ? moeda(p.preco_venda) : ''].filter(Boolean).join(' · '), p })),
    (x) => aplicarProduto(+inp.dataset.i, x.p)));
  el.querySelectorAll('[data-k="tecido"]').forEach(inp => autocompletar(inp, simples(cad.tecidos.map(t => t.nome)), (x) => { reg.itens[+inp.dataset.i].tecido = x.valor; marcar(); }));
  el.querySelectorAll('[data-k="cor"]').forEach(inp => autocompletar(inp, simples(cad.cores.map(c => c.nome)), (x) => { reg.itens[+inp.dataset.i].cor = x.valor; marcar(); }));
}

function novoCliente() {
  modal({
    titulo: 'Novo cliente',
    corpo: `<form id="fcli" class="grade g2">
      <label class="campo" style="grid-column:1/-1">Nome (academia, equipe, empresa) *<input name="nome" required value="${h(reg.cliente_id ? '' : reg.cliente_nome || '')}"></label>
      <label class="campo">Razão social<input name="razao_social"></label><label class="campo">CNPJ / CPF<input name="documento"></label>
      <label class="campo">Contato<input name="contato"></label><label class="campo">Celular / WhatsApp<input name="telefone"></label>
      <label class="campo">E-mail<input name="email" type="email"></label><label class="campo">Inscrição estadual<input name="inscricao_estadual"></label>
      <label class="campo" style="grid-column:1/-1">Endereço<input name="endereco"></label>
      <label class="campo">Cidade<input name="cidade"></label><label class="campo">UF<input name="uf" maxlength="2"></label></form>`,
    botoes: [{ texto: 'Cancelar' }, { texto: 'Cadastrar', classe: 'pri', acao: async (m) => {
      const f = m.querySelector('#fcli'); if (!f.reportValidity()) return false;
      const d = {}; new FormData(f).forEach((v, k) => { v = String(v).trim(); if (v) d[k] = k === 'uf' ? v.toUpperCase() : v; });
      const { data: c, error } = await db.from('clientes').insert(d).select().single();
      if (error) { toast(msgErro(error), 'erro'); return false; }
      limparCache(); cad = await cadastros(db, true);
      reg.cliente_nome = c.nome; reg.cliente_id = c.id; marcar(); editor();
      toast('Cliente cadastrado.', 'ok');
    } }]
  });
}

function ligarSaida() {
  const el = el0;
  el.querySelector('#pdf')?.addEventListener('click', gerarPdf);
  el.querySelector('#enviado')?.addEventListener('click', async () => {
    if (sujo && !await salvar()) return;
    mover(reg.id, 'ENVIADO');
  });
  el.querySelector('#aprovar')?.addEventListener('click', async () => {
    if (sujo && !await salvar()) return;
    const txt = reg.tipo === 'ESTOQUE' ? 'Aprovar esta produção para estoque?' : 'O cliente aprovou exatamente esta revisão do orçamento?';
    if (!await confirmar('Aprovação', txt, 'Sim, aprovado')) return;
    mover(reg.id, 'APROVADO');
  });
  el.querySelector('#reabrir')?.addEventListener('click', () => mover(reg.id, 'ELABORACAO'));
  el.querySelector('#recusar')?.addEventListener('click', () => mover(reg.id, 'RECUSADO'));
  el.querySelector('#pedido')?.addEventListener('click', virarPedido);
  el.querySelector('#duplicar')?.addEventListener('click', async () => {
    if (sujo && !travado() && !await confirmar('Duplicar', 'Há alterações não salvas. Duplicar a última versão salva?', 'Duplicar')) return;
    const { data: id, error } = await db.rpc('orcamento_duplicar', { p_id: reg.id });
    if (error) return toast(msgErro(error), 'erro');
    toast('Cópia criada em "Em elaboração".', 'ok'); abrir(id);
  });
  el.querySelector('#cancelar')?.addEventListener('click', async () => {
    const motivo = await pedirTexto('Cancelar', `Cancelar <b>${h(reg.numero)}</b>? Ele sai do quadro (aparece em "Mostrar recusados e cancelados").`, { rotulo: 'Motivo', botao: 'Cancelar orçamento' });
    if (!motivo) return;
    const { error } = await db.rpc('orcamento_mover', { p_id: reg.id, p_status: 'CANCELADO', p_motivo: motivo });
    if (error) return toast(msgErro(error), 'erro');
    toast('Cancelado.', 'ok'); reg = null; render(el0);
  });
}

function marcar() {
  sujo = true;
  const b = el0.querySelector('#salvar'); if (b) b.textContent = 'Salvar';
  const { sub, t, pecas } = totais();
  const x = el0.querySelector('#tot'); if (x) x.textContent = moeda(t);
  const s = el0.querySelector('#sub'); if (s) s.textContent = moeda(sub);
  const p = el0.querySelector('#pecas'); if (p) p.textContent = num(pecas) + ' peça(s)';
  reg.itens.forEach((it, i) => { const d = el0.querySelector(`[data-tot-item="${i}"]`); if (d) d.innerHTML = (it.tipo === 'PRODUTO' && adicional(it) ? `<span class="muted peq">inclui ${moeda(adicional(it))}/pç de personalização · </span>` : '') + moeda(totalItem(it)); });
}

function setGrade(it, tam, campo, valor) {
  let g = it.grade.find(x => x.tamanho === tam);
  if (!g) { g = { tamanho: tam, quantidade: '', valor_unitario: '' }; it.grade.push(g); }
  g[campo] = valor;
  it.grade.sort((a, b) => (cad.tamanhos.find(t => t.codigo === a.tamanho)?.ordem ?? 99) - (cad.tamanhos.find(t => t.codigo === b.tamanho)?.ordem ?? 99));
}

function aoDigitar(e) {
  const x = e.target; if (!reg) return;
  if (x.dataset.cab) {
    reg[x.dataset.cab] = x.value;
    if (x.dataset.cab === 'cliente_nome' && reg.tipo === 'CLIENTE') reg.cliente_id = cad.clientes.find(c => c.nome === x.value)?.id || null;
    marcar(); return;
  }
  if (x.dataset.i === undefined) return;
  const it = reg.itens[+x.dataset.i];
  if (x.dataset.tam !== undefined) { setGrade(it, x.dataset.tam, 'quantidade', x.value.replace(/\D/g, '')); x.closest('.gt').classList.toggle('tem', n(x.value) > 0); marcar(); return; }
  if (x.dataset.tampreco !== undefined) { setGrade(it, x.dataset.tampreco, 'valor_unitario', x.value); marcar(); return; }
  if (x.dataset.pk) { it.personalizacoes[+x.dataset.p][x.dataset.pk] = x.value; marcar(); return; }
  if (x.dataset.k && x.dataset.k !== 'tipo') { it[x.dataset.k] = x.value; marcar(); }
}

function aoMudar(e) {
  const x = e.target; if (!reg || x.dataset.i === undefined) return;
  const i = +x.dataset.i, it = reg.itens[i];
  if (x.dataset.prod !== undefined) {
    const p = cad.produtos.find(p => p.referencia + ' · ' + p.nome === x.value || p.referencia.toLowerCase() === x.value.trim().toLowerCase());
    if (p) aplicarProduto(i, p);
    return;
  }
  if (x.dataset.grupo !== undefined) { it._grupo = x.value; editor(); return; }
  if (x.dataset.precotam !== undefined) { it._precoTam = x.checked; if (!x.checked) it.grade.forEach(g => { g.valor_unitario = ''; }); marcar(); editor(); return; }
  if (x.dataset.k === 'tipo') {
    it.tipo = x.value;
    if (x.value !== 'PRODUTO') { it.grade = []; it.personalizacoes = []; it.produto_id = null; }
    if (x.value === 'FRETE' && !it.descricao) it.descricao = 'Frete';
    marcar(); editor(); return;
  }
  // a grade some/aparece o campo "Quantidade": redesenha quando muda de vazia para preenchida
  if (x.dataset.tam !== undefined) { const temG = it.grade.some(g => n(g.quantidade) > 0); if (temG !== !el0.querySelector(`[data-i="${i}"][data-k="quantidade"]`)) editor(); }
}

function payload() {
  const o = reg;
  return { ...o, itens: o.itens.map(it => ({
    tipo: it.tipo, produto_id: it.produto_id, referencia: it.referencia, descricao: it.descricao, tecido: it.tecido, cor: it.cor,
    quantidade: it.quantidade, valor_unitario: it.valor_unitario, observacao: it.observacao,
    grade: it.tipo === 'PRODUTO' ? it.grade.filter(g => n(g.quantidade) > 0) : [],
    personalizacoes: it.tipo === 'PRODUTO' ? it.personalizacoes : [],
  })) };
}

async function salvar() {
  if (reg.tipo === 'CLIENTE' && !String(reg.cliente_nome || '').trim()) { toast('Informe o cliente.', 'erro'); return false; }
  const { data: id, error } = await db.rpc('orcamento_salvar', { p: payload() });
  if (error) { toast(msgErro(error), 'erro'); return false; }
  toast(reg.id ? 'Salvo (nova revisão).' : 'Orçamento criado.', 'ok');
  limparCache();
  await abrir(id);
  return true;
}

async function virarPedido() {
  if (!await confirmar('Virar pedido', `Transformar <b>${h(reg.numero)}</b> (${h(reg.cliente_nome)}) em pedido? Cada tamanho da grade vira uma linha do pedido para a produção.`, 'Virar pedido')) return;
  const { error } = await db.rpc('orcamento_virar_pedido', { p_id: reg.id });
  if (error) return toast(msgErro(error), 'erro');
  toast('Pedido gerado.', 'ok'); reg = null; location.hash = '#/pedidos';
}

// ---------- PDF (impressão → salvar como PDF) ----------
async function gerarPdf() {
  if (sujo && !travado()) { if (!await salvar()) return; }
  const o = reg, E = EMPRESA_PDF, est = o.tipo === 'ESTOQUE', { sub, t, frete, pecas } = totais();
  const cli = o.cliente_id ? cad.clientes.find(c => c.id === o.cliente_id) : null;
  const validoAte = o.data ? new Date(new Date(o.data + 'T12:00:00').getTime() + (+o.validade_dias || 15) * 86400000).toLocaleDateString('pt-BR') : '';
  const prazo = [o.prazo_dias_uteis && `${o.prazo_dias_uteis} dias úteis após a confirmação do pedido`, o.previsao_entrega && `previsão ${data(o.previsao_entrega)}`].filter(Boolean).join(' · ') || 'A combinar';
  const ent = Math.round(t * E.entradaPercentual) / 100;
  const pers = it => it.personalizacoes.map(p => `${NOME_PERS[p.tipo]}${p.posicao ? ' · ' + p.posicao : ''}${p.descricao ? ': ' + p.descricao : ''}`);
  const unit = it => qtdItem(it) ? totalItem(it) / qtdItem(it) : 0;
  const detalhados = o.itens.map((it, i) => ({ it, i })).filter(({ it }) => it.tipo === 'PRODUTO' && (it.grade.some(g => n(g.quantidade) > 0) || it.personalizacoes.length || it.observacao));
  const tabelaGrade = (it) => {
    const g = it.grade.filter(x => n(x.quantidade) > 0); if (!g.length) return '';
    const precos = it._precoTam;
    return `<table style="width:auto"><thead><tr><th>Tamanho</th>${g.map(x => `<th class="n">${h(x.tamanho)}</th>`).join('')}<th class="n">Total</th></tr></thead>
      <tbody><tr><td>Quantidade</td>${g.map(x => `<td class="n">${Math.trunc(n(x.quantidade))}</td>`).join('')}<td class="n"><b>${qtdItem(it)}</b></td></tr>
      ${precos && !est ? `<tr><td>Preço/peça</td>${g.map(x => `<td class="n">${moeda((x.valor_unitario !== '' && x.valor_unitario != null ? n(x.valor_unitario) : n(it.valor_unitario)) + adicional(it))}</td>`).join('')}<td></td></tr>` : ''}</tbody></table>`;
  };
  const titulo = est ? 'PRODUÇÃO PARA ESTOQUE' : 'ORÇAMENTO';
  imprimirHtml(`<div class="doc">
    ${cabecalhoDoc(titulo, `${o.numero} · Revisão ${o.revisao} · ${data(o.data)}`)}
    <table class="info">
      <tr><td>${est ? 'Destino' : 'Cliente'}</td><td><b>${h(o.cliente_nome)}</b></td><td>Número</td><td>${h(o.numero)}</td></tr>
      ${cli ? `<tr><td>Razão social</td><td>${h(cli.razao_social || '—')}</td><td>CNPJ / CPF</td><td>${h(cli.documento || '—')}</td></tr>
      <tr><td>Contato</td><td>${h(cli.contato || '—')}</td><td>Telefone</td><td>${h(cli.telefone || '—')}</td></tr>` : ''}
      ${!est ? `<tr><td>Vendedor(a)</td><td>${h(o.vendedor || '—')}</td><td>Validade</td><td>${o.validade_dias || 15} dias (até ${validoAte})</td></tr>` : ''}
      <tr><td>Prazo de entrega</td><td colspan="3">${h(prazo)}</td></tr>
    </table>
    ${!est ? `<p style="font-style:italic;color:#8a857d;font-size:8.5pt">${h(E.cidade)}, ${new Date((o.data || hojeISO()) + 'T12:00:00').toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' })}. ${h(E.assunto)}.</p>` : ''}
    <h3>Itens</h3>
    <table><thead><tr><th>Item</th><th>Ref.</th><th>Produto</th><th>Tecido / cor</th><th>Tamanhos</th><th class="n">Qtd.</th>${!est ? '<th class="n">Unitário</th><th class="n">Total</th>' : ''}</tr></thead>
      <tbody>${o.itens.map((it, i) => `<tr><td>${i + 1}</td><td>${h(it.referencia || '—')}</td><td>${h(it.descricao)}${pers(it).map(p => `<br><small>${h(p)}</small>`).join('')}</td>
        <td>${h([it.tecido, it.cor].filter(Boolean).join(' / ') || '—')}</td><td>${h(textoGrade(it) || '—')}</td><td class="n">${num(qtdItem(it))}</td>
        ${!est ? `<td class="n">${it._precoTam ? 'média ' : ''}${moeda(unit(it))}</td><td class="n">${moeda(totalItem(it))}</td>` : ''}</tr>`).join('')}</tbody>
      <tfoot>${!est && n(o.desconto) ? `<tr><th colspan="7" class="n">Subtotal</th><th class="n">${moeda(sub)}</th></tr><tr><th colspan="7" class="n">Desconto</th><th class="n">− ${moeda(o.desconto)}</th></tr>` : ''}
        <tr><th colspan="5" class="n">TOTAL${frete ? ' (com frete)' : ''}</th><th class="n">${num(pecas)} pç</th>${!est ? `<th></th><th class="n">${moeda(t)}</th>` : ''}</tr></tfoot></table>
    ${detalhados.length ? `<h3>Detalhamento</h3>${detalhados.map(({ it, i }) => `<div style="margin-top:3mm;page-break-inside:avoid"><b>Item ${i + 1} · ${h([it.referencia, it.descricao, it.cor].filter(Boolean).join(' – '))}</b>
      ${tabelaGrade(it)}
      ${it.personalizacoes.length ? `<div>Personalização: ${pers(it).map(h).join(' · ')}</div>` : ''}
      ${it.observacao ? `<div>Observação: ${h(it.observacao)}</div>` : ''}</div>`).join('')}` : ''}
    ${est ? (o.observacoes_internas ? `<h3>Observações</h3><p>${h(o.observacoes_internas)}</p>` : '') : `
    <div class="total">VALOR TOTAL: ${moeda(t)}</div>
    <h3>Condições comerciais</h3>
    <table class="info">
      <tr><td>Condições de pagamento</td><td colspan="3">${E.entradaPercentual}% de entrada no fechamento do pedido: ${moeda(ent)} · ${100 - E.entradaPercentual}% na entrega: ${moeda(t - ent)}
        ${E.pixDescontoPercentual ? `<br>OU à vista no PIX com ${E.pixDescontoPercentual}% de desconto: ${moeda(t * (1 - E.pixDescontoPercentual / 100))}` : ''}
        ${E.cartaoParcelas > 1 ? `<br>OU em até ${E.cartaoParcelas}x no cartão de crédito: ${E.cartaoParcelas}x de ${moeda(t / E.cartaoParcelas)}` : ''}</td></tr>
      ${o.forma_pagamento ? `<tr><td>Forma combinada</td><td colspan="3">${h(o.forma_pagamento)}${o.parcelas ? ' · ' + o.parcelas + ' parcela(s)' : ''}</td></tr>` : ''}
      <tr><td>Dados bancários</td><td colspan="3">${E.banco.map(h).join('<br>')}</td></tr>
      ${o.observacoes ? `<tr><td>Observações</td><td colspan="3">${h(o.observacoes)}</td></tr>` : ''}
    </table>
    <h3>Informações importantes</h3><ul style="margin:0;padding-left:5mm">${E.informacoes.map(x => `<li>${h(x)}</li>`).join('')}</ul>
    <h3>Aceite do cliente</h3><p>Declaro estar de acordo com os itens, valores e condições deste orçamento.</p>
    <div class="assin"><div>${h(cli?.razao_social || o.cliente_nome)}</div><div>Data do aceite</div></div>
    <p style="margin-top:6mm">${E.despedida.map(h).join('<br>')}</p>
    <div class="rod">${h(E.rodape)}</div>`}
  </div>`, nomeArquivo([est ? 'Producao estoque' : 'Orcamento', o.numero, 'Rev ' + o.revisao, o.cliente_nome, data(o.data).replaceAll('/', '-')]));
  if (est || travado()) return;
  const { error } = await db.rpc('orcamento_pdf_gerado', { p_id: o.id });
  if (error) toast(msgErro(error), 'erro'); else { reg.pdf_revisao = reg.revisao; reg.pdf_atualizado = true; }
}
