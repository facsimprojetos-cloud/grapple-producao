import { db, tem } from '../app.js';
import { h, num, moeda, dataHora, chip, ler, toast, msgErro, modal, cadastros, limparCache, qtd, CATEGORIAS_MP } from '../util.js';
import { abrirCompra } from './compras.js';

// Insumos (matérias-primas) e estoque: saldo, o que está em compra, o que os pedidos e lotes vão precisar e o que falta comprar.
let filtro = { busca: '', categoria: '', so: '' };
let el0 = null;

export async function render(el) {
  el0 = el; el.oninput = null;
  const [lista, cad] = await Promise.all([ler(db.from('v_estoque').select('*').order('nome')), cadastros(db, true)]);
  const b = filtro.busca.toLowerCase();
  const f = lista.filter(m => (!filtro.categoria || m.categoria === filtro.categoria) &&
    (filtro.so !== 'comprar' || Number(m.a_comprar) > 0) && (filtro.so !== 'negativo' || Number(m.estoque) < 0) && (filtro.so === 'inativos' ? !m.ativo : m.ativo) &&
    (!b || [m.codigo, m.nome, m.categoria, m.fornecedor_nome].join(' ').toLowerCase().includes(b)));
  const cats = [...new Set([...CATEGORIAS_MP, ...lista.map(m => m.categoria).filter(Boolean)])];
  const podeMp = tem('cadastros') || tem('compras'), podeCompra = tem('compras');
  const faltam = f.filter(m => Number(m.a_comprar) > 0);
  el.innerHTML = `
    <div class="cab"><div><h1>Insumos e estoque</h1><p>Saldo de cada matéria-prima, o que já está comprado, quanto os pedidos e lotes vão consumir (pela estrutura do produto) e quanto falta comprar.</p></div>
      <div class="acoes">${podeMp ? '<button class="btn" id="novo">+ Matéria-prima</button>' : ''}
        ${podeCompra && faltam.length ? `<button class="btn acento" id="comprar">🛒 Comprar o que falta (${faltam.length})</button>` : ''}</div></div>
    <div class="filtros">
      <label class="campo">Buscar<input id="busca" value="${h(filtro.busca)}" placeholder="Código, nome, fornecedor…"></label>
      <label class="campo">Categoria<select id="cat"><option value="">Todas</option>${cats.map(c => `<option ${filtro.categoria === c ? 'selected' : ''}>${h(c)}</option>`).join('')}</select></label>
      <label class="campo">Mostrar<select id="so">${[['', 'Todos ativos'], ['comprar', 'Só o que falta comprar'], ['negativo', 'Estoque negativo'], ['inativos', 'Inativos']].map(([k, r]) => `<option value="${k}" ${filtro.so === k ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
    </div>
    <div class="tabela-wrap"><table><thead><tr><th>Código</th><th>Matéria-prima</th><th>Un.</th><th class="n">Estoque</th><th class="n">Em compra</th>
      <th class="n" title="Saldo dos pedidos ainda sem lote">Pedidos</th><th class="n" title="Lotes com corte ainda não lançado">Lotes</th><th class="n">Mínimo</th><th class="n">A comprar</th><th class="n">Custo médio</th><th></th></tr></thead>
      <tbody>${f.map(m => { const d = m.decimais;
        return `<tr><td class="forte" style="white-space:nowrap">${h(m.codigo)}</td><td>${h(m.nome)}<div class="peq muted">${h([m.categoria, m.fornecedor_nome, m.usos ? m.usos + ' SKU(s) na estrutura' : 'fora de estrutura'].filter(Boolean).join(' · '))}</div></td>
        <td>${h(m.unidade)}</td><td class="n forte" ${Number(m.estoque) < 0 ? 'style="color:var(--erro)"' : ''}>${qtd(m.estoque, d)}</td><td class="n">${Number(m.em_compra) ? qtd(m.em_compra, d) : ''}</td>
        <td class="n">${Number(m.necessidade_pedidos) ? qtd(m.necessidade_pedidos, d) : ''}</td><td class="n">${Number(m.necessidade_lotes) ? qtd(m.necessidade_lotes, d) : ''}</td>
        <td class="n">${Number(m.estoque_minimo) ? qtd(m.estoque_minimo, d) : ''}</td>
        <td class="n">${Number(m.a_comprar) ? chip(qtd(m.a_comprar, d, m.unidade), 'alerta') : ''}</td><td class="n">${Number(m.custo_medio) ? moeda(m.custo_medio) : ''}</td>
        <td style="white-space:nowrap"><div class="acoes" style="flex-wrap:nowrap"><button class="btn peq" data-mov="${m.id}">Movimentos</button>${podeCompra ? `<button class="btn peq" data-aj="${m.id}">Ajustar</button>` : ''}${podeMp ? `<button class="btn peq" data-ed="${m.id}">Editar</button>` : ''}</div></td></tr>`; }).join('')
        || '<tr><td colspan="11" class="vazio">Nenhuma matéria-prima.</td></tr>'}</tbody></table></div>
    <p class="peq muted" style="margin-top:8px">A comprar = pedidos + lotes + mínimo − estoque − em compra. Quantidades sempre na unidade da matéria-prima.</p>`;
  el.querySelector('#busca').onchange = (e) => { filtro.busca = e.target.value; render(el); };
  el.querySelector('#cat').onchange = (e) => { filtro.categoria = e.target.value; render(el); };
  el.querySelector('#so').onchange = (e) => { filtro.so = e.target.value; render(el); };
  el.querySelector('#novo')?.addEventListener('click', () => editar(null, cad));
  el.querySelector('#comprar')?.addEventListener('click', () => comprarFaltantes(faltam));
  el.querySelectorAll('[data-ed]').forEach(b => b.onclick = () => editar(lista.find(m => m.id === b.dataset.ed), cad));
  el.querySelectorAll('[data-aj]').forEach(b => b.onclick = () => ajustar(lista.find(m => m.id === b.dataset.aj)));
  el.querySelectorAll('[data-mov]').forEach(b => b.onclick = () => movimentos(lista.find(m => m.id === b.dataset.mov)));
}

function editar(m, cad) {
  const usado = m && m.usos > 0;
  modal({
    titulo: m ? `Matéria-prima ${m.codigo}` : 'Nova matéria-prima',
    corpo: `<form id="fm" class="grade g2">
      <label class="campo">Código *<input name="codigo" required value="${h(m?.codigo || '')}" placeholder="Ex.: TEC-014, AVI-001"></label>
      <label class="campo">Nome *<input name="nome" required value="${h(m?.nome || '')}" placeholder="Ex.: Brim preto (1,60 m)"></label>
      <label class="campo">Categoria<input name="categoria" list="dl-cat" value="${h(m?.categoria || '')}"></label>
      <label class="campo">Unidade de medida *<select name="unidade" required ${usado ? 'disabled' : ''}>${cad.unidades.map(u => `<option value="${h(u.codigo)}" ${(m?.unidade || 'M') === u.codigo ? 'selected' : ''}>${h(u.codigo)} — ${h(u.nome)}</option>`).join('')}</select>
        ${usado ? '<small class="muted">Já usada na estrutura: a unidade não muda (estrutura, compra e baixa usam a mesma).</small>' : '<small class="muted">É a unidade da estrutura, da compra e da baixa no estoque.</small>'}</label>
      <label class="campo">Largura do rolo (m) <small class="muted">tecidos</small><input name="largura_m" inputmode="decimal" value="${h(m?.largura_m ?? '')}"></label>
      <label class="campo">Estoque mínimo<input name="estoque_minimo" inputmode="decimal" value="${h(m?.estoque_minimo ?? 0)}"></label>
      <label class="campo">Fornecedor padrão<select name="fornecedor_id"><option value="">—</option>${cad.fornecedores.filter(x => x.ativo).map(x => `<option value="${x.id}" ${m?.fornecedor_id === x.id ? 'selected' : ''}>${h(x.nome)}</option>`).join('')}</select></label>
      ${m ? `<label class="campo"><span><input type="checkbox" name="ativo" ${m.ativo ? 'checked' : ''} style="width:auto;min-height:0"> Ativa</span></label>` : ''}
      <label class="campo" style="grid-column:1/-1">Observação<input name="observacao" value="${h(m?.observacao || '')}"></label>
      <datalist id="dl-cat">${CATEGORIAS_MP.map(c => `<option value="${h(c)}">`).join('')}</datalist></form>`,
    botoes: [{ texto: 'Cancelar' }, { texto: 'Salvar', classe: 'pri', acao: async (el) => {
      const f = el.querySelector('#fm'); if (!f.reportValidity()) return false;
      const n = (v) => v === '' ? null : Number(String(v).replace(',', '.'));
      const d = { codigo: f.codigo.value.trim().toUpperCase(), nome: f.nome.value.trim(), categoria: f.categoria.value.trim() || null,
        largura_m: n(f.largura_m.value), estoque_minimo: n(f.estoque_minimo.value) ?? 0, fornecedor_id: f.fornecedor_id.value || null, observacao: f.observacao.value.trim() || null };
      if (!usado) d.unidade = f.unidade.value;
      if (m) d.ativo = f.ativo.checked;
      const { error } = m ? await db.from('materias_primas').update(d).eq('id', m.id) : await db.from('materias_primas').insert(d);
      if (error) { toast(msgErro(error), 'erro'); return false; }
      limparCache(); toast('Matéria-prima salva.', 'ok'); render(el0);
    } }]
  });
}

function ajustar(m) {
  modal({
    titulo: `Ajustar estoque · ${m.nome}`,
    corpo: `<p>Saldo no sistema: <b>${qtd(m.estoque, m.decimais, m.unidade)}</b>. Informe o saldo contado; o sistema lança a diferença como ajuste.</p>
      <form id="fa" class="grade g2"><label class="campo">Saldo contado (${h(m.unidade)}) *<input name="saldo" required inputmode="decimal"></label>
      <label class="campo">Motivo *<input name="obs" required placeholder="Ex.: inventário, perda, saldo inicial"></label></form>`,
    botoes: [{ texto: 'Cancelar' }, { texto: 'Ajustar', classe: 'pri', acao: async (el) => {
      const f = el.querySelector('#fa'); if (!f.reportValidity()) return false;
      const { data: dif, error } = await db.rpc('estoque_ajustar', { p_mp: m.id, p_saldo_contado: Number(f.saldo.value.replace(',', '.')), p_obs: f.obs.value });
      if (error) { toast(msgErro(error), 'erro'); return false; }
      toast(Number(dif) ? `Ajuste lançado: ${qtd(dif, m.decimais, m.unidade)}.` : 'Saldo já estava igual.', 'ok'); render(el0);
    } }]
  });
}

async function movimentos(m) {
  const movs = await ler(db.from('estoque_mov').select('*').eq('mp_id', m.id).order('em', { ascending: false }).limit(200));
  const TIPO = { COMPRA: ['Compra', 'ok'], CORTE: ['Corte', 'info'], AJUSTE: ['Ajuste', 'alerta'], ESTORNO: ['Estorno', 'alerta'] };
  modal({
    titulo: `Movimentos · ${m.nome}`, largo: true, botoes: [{ texto: 'Fechar' }],
    corpo: `<p>Saldo atual: <b>${qtd(m.estoque, m.decimais, m.unidade)}</b></p>
      <div class="tabela-wrap"><table><thead><tr><th>Data</th><th>Tipo</th><th class="n">Quantidade</th><th class="n">Custo</th><th>Origem</th><th>Usuário</th></tr></thead>
      <tbody>${movs.map(x => `<tr><td>${dataHora(x.em)}</td><td>${chip(...(TIPO[x.tipo] || [x.tipo, '']))}</td>
        <td class="n forte" style="color:${Number(x.quantidade) < 0 ? 'var(--erro)' : 'var(--ok)'}">${Number(x.quantidade) > 0 ? '+' : ''}${qtd(x.quantidade, m.decimais, m.unidade)}</td>
        <td class="n">${x.custo_unitario != null ? moeda(x.custo_unitario) : ''}</td><td>${h(x.observacao || '')}</td><td>${h(x.usuario || '')}</td></tr>`).join('')
        || '<tr><td colspan="6" class="vazio">Sem movimentos.</td></tr>'}</tbody></table></div>`
  });
}

// Abre uma compra nova já com os itens que faltam (agrupados por fornecedor padrão, se houver só um)
function comprarFaltantes(faltam) {
  const forn = [...new Set(faltam.map(m => m.fornecedor_id).filter(Boolean))];
  abrirCompra(null, {
    fornecedor_id: forn.length === 1 ? forn[0] : '',
    itens: faltam.map(m => ({ mp_id: m.id, quantidade: Number(m.a_comprar), valor_unitario: Number(m.custo_medio) || '' })),
  }, () => { location.hash = '#/compras'; });
}
