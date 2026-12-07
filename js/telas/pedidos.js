import { db, tem } from '../app.js';
import { lerPropostaTiny } from '../tiny.js';
import {
  h, num, moeda, data, chip, ler, toast, msgErro, modal, confirmar, pedirTexto, cadastros, limparCache, hojeISO,
  STATUS_PROD, nomeModelo, ordTam, imprimirHtml, cabecalhoDoc, nomeArquivo
} from '../util.js';

// pdf.js 6.2.108 servido pelo próprio site (o worker precisa ser do mesmo endereço)
const PDFJS = new URL('../../vendor/pdfjs/pdf.min.mjs', import.meta.url).href;
const PDFJS_WORKER = new URL('../../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
let pdfjs = null;
async function carregarPdfjs() {
  if (!pdfjs) { pdfjs = await import(PDFJS); pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; }
  return pdfjs;
}

let filtro = { busca: '', tipo: '', status: 'ATIVOS' };
let el0 = null;

export async function render(el) {
  el0 = el;
  let q = db.from('v_pedidos').select('*').order('criado_em', { ascending: false }).limit(500);
  if (filtro.status === 'ATIVOS') q = q.eq('situacao', 'ATIVO');
  else if (filtro.status) q = q.eq('status_producao', filtro.status);
  if (filtro.tipo) q = q.eq('tipo', filtro.tipo);
  const lista = await ler(q);
  const b = filtro.busca.toLowerCase();
  const f = lista.filter(p => !b || [p.numero, p.cliente_nome, p.observacoes].join(' ').toLowerCase().includes(b));
  const hoje = hojeISO(), pode = tem('comercial');
  el.innerHTML = `
    <div class="cab"><div><h1>Pedidos</h1><p>Importe o PDF da proposta/pedido do Tiny. As peças entram no saldo a produzir e são juntadas em lotes em <a href="#/agregador">Montar lote</a>.</p></div>
      ${pode ? `<div class="acoes"><label class="btn acento" style="cursor:pointer">⬆ Importar PDF do Tiny<input type="file" id="pdfs" accept="application/pdf,.pdf" multiple hidden></label>
        <button class="btn" id="estoque">+ Produção para estoque</button></div>` : ''}</div>
    <div id="soltar" class="card" style="border:2px dashed var(--linha);text-align:center;color:var(--sub);${pode ? '' : 'display:none'}">Arraste aqui um ou mais PDFs do Tiny (proposta comercial, pedido ou ordem de compra)</div>
    <div class="filtros">
      <label class="campo">Buscar<input id="busca" value="${h(filtro.busca)}" placeholder="Número, cliente…"></label>
      <label class="campo">Situação<select id="status">${[['ATIVOS', 'Ativos'], ['', 'Todos'], ...Object.entries(STATUS_PROD).map(([k, v]) => [k, v[0]])].map(([k, r]) => `<option value="${k}" ${filtro.status === k ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
      <label class="campo">Tipo<select id="tipo"><option value="">Todos</option><option value="CLIENTE" ${filtro.tipo === 'CLIENTE' ? 'selected' : ''}>Clientes</option><option value="ESTOQUE" ${filtro.tipo === 'ESTOQUE' ? 'selected' : ''}>Estoque</option></select></label>
    </div>
    <div class="tabela-wrap"><table><thead><tr><th>Pedido</th><th>Cliente</th><th>Data</th><th>Entrega</th><th class="n">Peças</th><th>Produção</th><th class="n">Total</th><th>Situação</th></tr></thead>
      <tbody>${f.map(p => { const st = STATUS_PROD[p.status_producao] || [p.status_producao, ''];
        const pct = p.pecas ? Math.round(100 * p.alocado / p.pecas) : 0, pctP = p.pecas ? Math.round(100 * p.produzido / p.pecas) : 0;
        return `<tr data-id="${p.id}" style="cursor:pointer"><td class="forte">${h(p.numero)}${p.origem === 'MANUAL' ? ' ' + chip('manual') : ''}</td>
        <td>${h(p.cliente_nome)} ${p.tipo === 'ESTOQUE' ? chip('Estoque', 'info') : ''}</td><td>${data(p.data)}</td>
        <td>${data(p.previsao_entrega) || '<span class="muted">—</span>'} ${p.previsao_entrega && p.previsao_entrega < hoje && p.situacao === 'ATIVO' && p.status_producao !== 'PRONTO' ? chip('Atrasado', 'erro') : ''}</td>
        <td class="n">${num(p.pecas)}</td>
        <td style="min-width:130px"><div class="peq muted">${pct}% em lote · ${pctP}% pronto</div><div class="barra"><i style="width:${pct}%;opacity:.45"></i></div><div class="barra" style="margin-top:2px"><i style="width:${pctP}%"></i></div></td>
        <td class="n">${p.total != null ? moeda(p.total) : '—'}</td><td>${chip(st[0], st[1])}</td></tr>`; }).join('')
        || '<tr><td colspan="8" class="vazio">Nenhum pedido. Importe um PDF do Tiny.</td></tr>'}</tbody>
      ${f.length ? `<tfoot><tr><th colspan="4">${f.length} pedido(s)</th><th class="n">${num(f.reduce((a, p) => a + p.pecas, 0))}</th><th class="peq">${num(f.reduce((a, p) => a + p.saldo, 0))} peças sem lote</th><th class="n">${moeda(f.reduce((a, p) => a + Number(p.total || 0), 0))}</th><th></th></tr></tfoot>` : ''}</table></div>`;
  el.querySelector('#busca').onchange = (e) => { filtro.busca = e.target.value; render(el); };
  el.querySelector('#status').onchange = (e) => { filtro.status = e.target.value; render(el); };
  el.querySelector('#tipo').onchange = (e) => { filtro.tipo = e.target.value; render(el); };
  el.querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = () => abrir(f.find(p => p.id === tr.dataset.id)));
  el.querySelector('#pdfs')?.addEventListener('change', (e) => importarArquivos([...e.target.files]));
  el.querySelector('#estoque')?.addEventListener('click', pedidoEstoque);
  const zona = el.querySelector('#soltar');
  zona.ondragover = (e) => { e.preventDefault(); zona.style.borderColor = 'var(--acento)'; };
  zona.ondragleave = () => { zona.style.borderColor = 'var(--linha)'; };
  zona.ondrop = (e) => { e.preventDefault(); zona.style.borderColor = 'var(--linha)'; importarArquivos([...e.dataTransfer.files].filter(f => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name))); };
}

// ---------- Importação ----------
async function importarArquivos(arquivos) {
  if (!arquivos.length) return;
  let lib;
  try { lib = await carregarPdfjs(); } catch (e) { return toast('Não consegui carregar o leitor de PDF. Verifique a internet.', 'erro'); }
  const cad = await cadastros(db, true);
  for (const arq of arquivos) {
    let r;
    try { r = await lerPropostaTiny(lib, new Uint8Array(await arq.arrayBuffer())); }
    catch (e) { console.error(e); toast(`${arq.name}: não consegui ler o PDF.`, 'erro'); continue; }
    r.arquivo_nome = arq.name;
    const ok = await revisar(r, cad);
    if (ok === 'parar') break;
  }
  limparCache(); render(el0);
}

// Mostra o que foi lido para conferir antes de gravar. Devolve true (importou), false (pulou) ou 'parar'.
function revisar(r, cad) {
  return new Promise(res => {
    let resultado = false;
    const novos = r.itens.filter(i => !cad.skuMap.has(i.sku));
    const soma = r.itens.reduce((a, i) => a + (i.quantidade || 0), 0);
    const tipo0 = r.tipo_sugerido || 'CLIENTE';
    const m = modal({
      titulo: `Conferir ${r.tipo_documento || 'pedido'} ${r.numero || ''} · ${r.arquivo_nome}`, largo: true,
      corpo: `${r.avisos.length ? `<div class="aviso-box">${r.avisos.map(h).join('<br>')}</div>` : ''}
        <form id="fi" class="grade g4">
          <label class="campo">Número no Tiny *<input name="numero" required value="${h(r.numero || '')}"></label>
          <label class="campo">Tipo<select name="tipo"><option value="CLIENTE"${tipo0 === 'CLIENTE' ? ' selected' : ''}>Pedido de cliente</option><option value="ESTOQUE"${tipo0 === 'ESTOQUE' ? ' selected' : ''}>Produção para estoque</option></select></label>
          <label class="campo" id="c-nome">Cliente *<input name="nome" ${tipo0 === 'CLIENTE' ? 'required' : ''} value="${h(r.cliente.nome || '')}"></label>
          <label class="campo" id="c-doc">CNPJ / CPF<input name="documento" value="${h(r.cliente.documento || '')}"></label>
          <label class="campo">Data<input type="date" name="data" value="${h(r.data || hojeISO())}"></label>
          <label class="campo">Previsão de entrega<input type="date" name="previsao_entrega" value="${h(r.previsao_entrega || '')}"></label>
          <label class="campo" style="grid-column:span 2">Observações<input name="observacoes" value="${h(r.observacoes || '')}" placeholder="Ex.: prazo de entrega duas semanas"></label>
        </form>
        <p class="peq muted" style="margin:8px 0">${h([r.cliente.endereco, [r.cliente.cidade, r.cliente.uf].filter(Boolean).join('/'), r.cliente.telefone].filter(Boolean).join(' · '))}</p>
        <div class="tabela-wrap"><table><thead><tr><th>SKU</th><th>Modelo</th><th>Tam.</th><th>Descrição</th><th class="n">Qtd</th><th class="n">Preço</th><th class="n">Total</th></tr></thead>
          <tbody>${r.itens.map(i => { const s = cad.skuMap.get(i.sku), mo = s && cad.modMap.get(s.modelo_chave);
            return `<tr><td class="forte">${h(i.sku)}</td><td>${s ? h(nomeModelo(mo)) : chip('SKU novo', 'alerta')}</td><td>${h(s?.tamanho || '')}</td>
              <td class="peq">${h(i.descricao)}</td><td class="n">${num(i.quantidade)}</td><td class="n">${i.preco_unitario != null ? moeda(i.preco_unitario) : ''}</td><td class="n">${i.total != null ? moeda(i.total) : ''}</td></tr>`; }).join('')}</tbody>
          <tfoot><tr><th colspan="4">${r.itens.length} itens</th><th class="n">${num(soma)}</th><th class="n">Frete ${moeda(r.frete || 0)}</th><th class="n">${r.total != null ? moeda(r.total) : ''}</th></tr></tfoot></table></div>
        ${r.fornecedor ? `<p class="peq muted">Ordem de compra para o fornecedor <b>${h(r.fornecedor)}</b>${tipo0 === 'ESTOQUE' ? ': entra como produção para o estoque da loja.' : '.'}</p>` : ''}
        ${novos.length ? `<p class="peq" style="color:var(--alerta)">${novos.length} SKU(s) ainda não estão no catálogo e serão cadastrados automaticamente. Confira o modelo deles depois em Cadastros › SKUs.</p>` : ''}`,
      botoes: [{ texto: 'Parar', acao: () => { resultado = 'parar'; } }, { texto: 'Pular este' },
        { texto: 'Importar', classe: 'pri', acao: async (el) => {
          const f = el.querySelector('#fi'); if (!f.reportValidity()) return false;
          const d = Object.fromEntries(new FormData(f));
          const p = { origem: 'TINY', tipo: d.tipo || 'CLIENTE', numero: d.numero.trim(), data: d.data, previsao_entrega: d.previsao_entrega || null,
            validade_dias: r.validade_dias, total_itens: r.total_itens, frete: r.frete, desconto: r.desconto, total: r.total,
            observacoes: d.observacoes, arquivo_nome: r.arquivo_nome,
            cliente: d.tipo === 'ESTOQUE' ? {} : { ...r.cliente, nome: d.nome.trim(), documento: d.documento.trim() },
            itens: r.itens.map(i => ({ sku: i.sku, descricao: i.descricao, quantidade: i.quantidade, unidade: i.unidade, preco_unitario: i.preco_unitario, total: i.total })) };
          let { error } = await db.rpc('pedido_importar', { p, p_substituir: false });
          if (error && /JA_IMPORTADO/.test(error.message)) {
            if (!await confirmar('Pedido já importado', h(error.message.replace(/^.*JA_IMPORTADO:\s*/, '')) + '<br>Substituir pelos dados deste PDF? (Só é possível se nenhuma peça dele estiver em lote.)', 'Substituir', 'perigo')) return false;
            ({ error } = await db.rpc('pedido_importar', { p, p_substituir: true }));
          }
          if (error) { toast(msgErro(error), 'erro'); return false; }
          toast(`${p.tipo === 'ESTOQUE' ? 'Produção para estoque' : 'Pedido'} ${p.numero} importado: ${num(soma)} peças.`, 'ok'); resultado = true;
        } }]
    });
    const fi = m.el.querySelector('#fi'), selTipo = fi.querySelector('[name=tipo]');
    const ajustaTipo = () => { const est = selTipo.value === 'ESTOQUE'; fi.querySelector('[name=nome]').required = !est;
      ['#c-nome', '#c-doc'].forEach(q => { fi.querySelector(q).style.opacity = est ? .45 : 1; }); };
    selTipo.addEventListener('change', ajustaTipo); ajustaTipo();
    const obs = new MutationObserver(() => { if (!document.body.contains(m.el)) { obs.disconnect(); res(resultado); } });
    obs.observe(document.getElementById('modal-raiz'), { childList: true });
  });
}

// ---------- Produção para estoque (lançamento manual por modelo e grade) ----------
async function pedidoEstoque() {
  const cad = await cadastros(db, true);
  const mods = cad.modelos.filter(m => m.ativo);
  const grade = (chave) => cad.skus.filter(s => s.modelo_chave === chave && s.ativo).sort((a, b) => ordTam(cad, a.tamanho) - ordTam(cad, b.tamanho));
  modal({
    titulo: 'Produção para estoque', largo: true,
    corpo: `<p class="muted peq">Vira um pedido do tipo Estoque. As peças entram no agregador junto com os pedidos dos clientes.</p>
      <div class="grade g2"><label class="campo">Modelo<select id="mod"><option value="">Selecione…</option>${mods.map(m => `<option value="${h(m.chave)}">${h(m.chave)} · ${h(nomeModelo(m))}</option>`).join('')}</select></label>
      <label class="campo">Observação<input id="obs"></label></div>
      <div id="gr" class="grade-tam" style="margin-top:10px"></div>`,
    aoAbrir: (el) => { el.querySelector('#mod').onchange = (e) => {
      el.querySelector('#gr').innerHTML = grade(e.target.value).map(s => `<div class="gt"><b>${h(s.tamanho || s.sku)}</b><input data-sku="${h(s.sku)}" inputmode="numeric" placeholder="0"></div>`).join('') || '<span class="muted">Modelo sem SKUs.</span>';
    }; },
    botoes: [{ texto: 'Cancelar' }, { texto: 'Lançar', classe: 'pri', acao: async (el) => {
      const itens = [...el.querySelectorAll('[data-sku]')].map(i => ({ sku: i.dataset.sku, quantidade: parseInt(i.value, 10) || 0 })).filter(i => i.quantidade > 0);
      if (!itens.length) { toast('Informe as quantidades.', 'erro'); return false; }
      const { error } = await db.rpc('pedido_importar', { p: { origem: 'MANUAL', tipo: 'ESTOQUE', observacoes: el.querySelector('#obs').value, itens } });
      if (error) { toast(msgErro(error), 'erro'); return false; }
      toast('Produção para estoque lançada.', 'ok'); render(el0);
    } }]
  });
}

// ---------- Detalhe ----------
async function abrir(p) {
  const cad = await cadastros(db);
  const [itens, lotes] = await Promise.all([
    ler(db.from('v_pedido_itens').select('*').eq('pedido_id', p.id).order('ordem')),
    ler(db.from('lote_itens').select('quantidade,pedido_item_id,lote:lotes(numero,situacao,etapa_codigo)').in('pedido_item_id', (await ler(db.from('pedido_itens').select('id').eq('pedido_id', p.id))).map(x => x.id))),
  ]);
  const porItem = new Map(); lotes.filter(l => l.lote.situacao !== 'CANCELADO').forEach(l => { const a = porItem.get(l.pedido_item_id) || []; a.push(l); porItem.set(l.pedido_item_id, a); });
  const etapa = (c) => cad.etapas.find(e => e.codigo === c)?.nome || c;
  const st = STATUS_PROD[p.status_producao] || [p.status_producao, ''];
  const ativo = p.situacao === 'ATIVO', pode = tem('comercial');
  const botoes = [{ texto: 'Fechar' }, { texto: 'Imprimir', acao: () => { imprimir(p, itens, cad); return false; } }];
  if (pode && ativo) botoes.push({ texto: 'Cancelar pedido', classe: 'perigo', acao: async () => {
    const m = await pedirTexto('Cancelar pedido', `Cancelar o pedido <b>${h(p.numero)}</b>? Peças dele que já estão em lote continuam sendo produzidas, mas passam para o estoque.`, { botao: 'Cancelar pedido' });
    if (!m) return false;
    const { data: n, error } = await db.rpc('pedido_cancelar', { p_id: p.id, p_motivo: m });
    if (error) { toast(msgErro(error), 'erro'); return false; }
    toast(n ? `Pedido cancelado. ${n} linha(s) em lote foram para o estoque.` : 'Pedido cancelado.', 'ok'); render(el0);
  } });
  if (pode && !itens.some(i => i.alocado > 0)) botoes.push({ texto: 'Excluir pedido', classe: 'perigo', acao: async () => {
    if (!await confirmar('Excluir pedido', `Excluir o pedido <b>${h(p.numero)}</b> de ${h(p.cliente_nome)}? Ele some do sistema e as peças saem do saldo a produzir. Não dá para desfazer (é só importar o PDF de novo).`, 'Excluir', 'perigo')) return false;
    const { error } = await db.rpc('pedido_excluir', { p_id: p.id });
    if (error) { toast(msgErro(error), 'erro'); return false; }
    toast(`Pedido ${p.numero} excluído.`, 'ok'); render(el0);
  } });
  if (pode && p.situacao !== 'CANCELADO') botoes.push({ texto: p.situacao === 'ENTREGUE' ? 'Desfazer entrega' : 'Marcar entregue', acao: async () => {
    if (p.situacao === 'ATIVO' && p.status_producao !== 'PRONTO' && !await confirmar('Entregar', 'Este pedido ainda não está pronto. Marcar como entregue assim mesmo?', 'Marcar entregue')) return false;
    const { error } = await db.rpc('pedido_entregar', { p_id: p.id, p_entregue: p.situacao !== 'ENTREGUE' });
    if (error) { toast(msgErro(error), 'erro'); return false; }
    toast('Pedido atualizado.', 'ok'); render(el0);
  } });
  if (pode && ativo) botoes.push({ texto: 'Salvar', classe: 'pri', acao: async (el) => {
    const f = el.querySelector('#fp');
    const { error } = await db.rpc('pedido_atualizar', { p_id: p.id, p_previsao: f.previsao.value || null, p_observacoes: f.obs.value });
    if (error) { toast(msgErro(error), 'erro'); return false; }
    toast('Pedido atualizado.', 'ok'); render(el0);
  } });
  modal({
    titulo: `Pedido ${p.numero}`, largo: true, botoes,
    corpo: `<div class="grade g4">
        <div><small class="muted">Cliente</small><div class="forte">${h(p.cliente_nome)}</div></div>
        <div><small class="muted">Data</small><div>${data(p.data)}</div></div>
        <div><small class="muted">Total</small><div class="forte">${p.total != null ? moeda(p.total) : '—'}</div></div>
        <div><small class="muted">Produção</small><div>${chip(st[0], st[1])} ${num(p.produzido)}/${num(p.pecas)} prontas</div></div></div>
      ${p.situacao === 'CANCELADO' ? `<div class="erro-box" style="margin-top:10px">Cancelado: ${h(p.motivo_cancelamento || '')}</div>` : ''}
      <div class="tabela-wrap" style="margin-top:12px"><table><thead><tr><th>SKU</th><th>Modelo</th><th>Tam.</th><th class="n">Qtd</th><th class="n">Em lote</th><th class="n">Pronto</th><th class="n">Falta lote</th><th>Lotes</th></tr></thead>
        <tbody>${itens.map(i => `<tr><td class="forte">${h(i.sku)}</td><td>${h(nomeModelo(cad.modMap.get(i.modelo_chave)) || i.modelo_chave)}</td><td>${h(i.tamanho || '')}</td>
          <td class="n">${i.quantidade}</td><td class="n">${i.alocado}</td><td class="n">${i.produzido}</td><td class="n ${i.saldo ? 'forte' : ''}">${i.saldo || ''}</td>
          <td class="peq">${(porItem.get(i.id) || []).map(l => `${h(l.lote.numero)} (${l.quantidade}) ${l.lote.situacao === 'CONCLUIDO' ? chip('pronto', 'ok') : chip(etapa(l.lote.etapa_codigo), 'info')}`).join('<br>')}</td></tr>`).join('')}</tbody></table></div>
      ${pode && ativo ? `<form id="fp" class="grade g3" style="margin-top:12px">
        <label class="campo">Previsão de entrega<input type="date" name="previsao" value="${h(p.previsao_entrega || '')}"></label>
        <label class="campo" style="grid-column:span 2">Observações<input name="obs" value="${h(p.observacoes || '')}"></label></form>`
        : p.observacoes ? `<p>${h(p.observacoes)}</p>` : ''}
      <p class="peq muted" style="margin-top:8px">${p.origem === 'TINY' ? 'Importado do Tiny' : 'Lançado à mão'}${p.arquivo_nome ? ' · ' + h(p.arquivo_nome) : ''} · ${h(p.criado_por || '')}</p>`
  });
}

function imprimir(p, itens, cad) {
  imprimirHtml(`<div class="doc">
    ${cabecalhoDoc('PEDIDO ' + p.numero, `${h(p.cliente_nome)} · ${data(p.data)}`)}
    <table class="info"><tr><td>Cliente</td><td><b>${h(p.cliente_nome)}</b></td><td>Entrega</td><td>${data(p.previsao_entrega) || '—'}</td></tr>
      <tr><td>Peças</td><td>${num(p.pecas)}</td><td>Situação</td><td>${h((STATUS_PROD[p.status_producao] || [p.status_producao])[0])}</td></tr></table>
    <table><thead><tr><th>SKU</th><th>Modelo</th><th>Tam.</th><th class="n">Qtd</th><th class="n">Em lote</th><th class="n">Pronto</th></tr></thead>
      <tbody>${itens.map(i => `<tr><td>${h(i.sku)}</td><td>${h(nomeModelo(cad.modMap.get(i.modelo_chave)))}</td><td>${h(i.tamanho || '')}</td><td class="n">${i.quantidade}</td><td class="n">${i.alocado}</td><td class="n">${i.produzido}</td></tr>`).join('')}</tbody></table>
    ${p.observacoes ? `<h3>Observações</h3><p>${h(p.observacoes)}</p>` : ''}
  </div>`, nomeArquivo(['Pedido', p.numero, p.cliente_nome]));
}
