import { db, tem } from '../app.js';
import { h, num, chip, ler, toast, msgErro, confirmar, modal, cadastros, limparCache, ordTam, nomeModelo, qtd, numCampo, autocompletar } from '../util.js';

// Estrutura de produto: para cada modelo, quanto de cada matéria-prima uma peça consome, por tamanho, na unidade da matéria-prima.
let filtro = { busca: '', so: '' };
let editando = null;   // { chave, modelo, skus, linhas:[{mp_id, parte, observacao, q:{sku: valor}}] }
let sujo = false;
let el0 = null, cad = null;

export async function render(el) {
  el0 = el; el.oninput = null;
  cad = await cadastros(db, true);
  if (editando) return editor();
  const lista = await ler(db.from('v_estrutura_modelo').select('*').order('modelo_chave'));
  const b = filtro.busca.toLowerCase();
  const f = lista.filter(m => (!filtro.so || (filtro.so === 'sem' ? m.skus_com_estrutura < m.skus : m.skus_com_estrutura === m.skus)) &&
    (!b || [m.modelo_chave, m.nome, m.cor, m.categoria, m.insumos].join(' ').toLowerCase().includes(b)));
  el.innerHTML = `
    <div class="cab"><div><h1>Estrutura de produto</h1><p>Matérias-primas que cada modelo consome, por tamanho. É daqui que saem a necessidade de compra e a baixa no lançamento do corte.</p></div></div>
    <div class="filtros">
      <label class="campo">Buscar<input id="busca" value="${h(filtro.busca)}" placeholder="Modelo, cor, insumo…"></label>
      <label class="campo">Mostrar<select id="so">${[['', 'Todos'], ['sem', 'Sem estrutura completa'], ['com', 'Com estrutura']].map(([k, r]) => `<option value="${k}" ${filtro.so === k ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
    </div>
    <div class="tabela-wrap"><table><thead><tr><th>Modelo</th><th>Categoria</th><th>Insumos</th><th>Estrutura</th></tr></thead>
      <tbody>${f.map(m => `<tr data-m="${h(m.modelo_chave)}" style="cursor:pointer"><td class="forte">${h(m.modelo_chave)}<div class="peq muted">${h(nomeModelo(m))}</div></td>
        <td>${h(m.categoria || '')}</td><td class="peq">${h(m.insumos || '')}</td>
        <td>${m.skus_com_estrutura === m.skus && m.skus ? chip('Completa', 'ok') : m.skus_com_estrutura ? chip(`${m.skus_com_estrutura}/${m.skus} tamanhos`, 'alerta') : chip('Sem estrutura', 'erro')}</td></tr>`).join('')
        || '<tr><td colspan="4" class="vazio">Nenhum modelo.</td></tr>'}</tbody></table></div>`;
  el.querySelector('#busca').onchange = (e) => { filtro.busca = e.target.value; render(el); };
  el.querySelector('#so').onchange = (e) => { filtro.so = e.target.value; render(el); };
  el.querySelectorAll('[data-m]').forEach(tr => tr.onclick = () => abrir(tr.dataset.m));
}

async function carregarLinhas(chave) {
  const skus = cad.skus.filter(s => s.modelo_chave === chave).sort((a, b) => ordTam(cad, a.tamanho) - ordTam(cad, b.tamanho));
  const est = skus.length ? await ler(db.from('estrutura').select('*').in('sku', skus.map(s => s.sku))) : [];
  const g = new Map();
  est.forEach(e => { const k = e.mp_id + '|' + (e.parte || ''); const l = g.get(k) || { mp_id: e.mp_id, parte: e.parte || '', observacao: e.observacao || '', q: {} }; l.q[e.sku] = e.quantidade; g.set(k, l); });
  return { skus, linhas: [...g.values()].sort((a, b) => a.parte.localeCompare(b.parte)) };
}

async function abrir(chave) {
  const { skus, linhas } = await carregarLinhas(chave);
  editando = { chave, modelo: cad.modMap.get(chave), skus, linhas };
  sujo = false;
  editor();
}

const un = (mp_id) => cad.unidades.find(u => u.codigo === cad.mpMap.get(mp_id)?.unidade) || { codigo: '', decimais: 3 };

function editor() {
  const el = el0, E = editando, pode = tem('cadastros');
  const mpTxt = (id) => { const m = cad.mpMap.get(id); return m ? m.codigo + ' · ' + m.nome : ''; };
  el.innerHTML = `
    <div class="cab"><div><h1>Estrutura · ${h(nomeModelo(E.modelo) || E.chave)}</h1><p>${h(E.chave)} · quantidade por peça, na unidade da matéria-prima. Use "Todos" para repetir o mesmo valor em todos os tamanhos.</p></div>
      <div class="acoes"><button class="btn" id="voltar">← Voltar</button></div></div>
    <fieldset ${pode ? '' : 'disabled'} style="border:0;padding:0;margin:0">
    <div class="tabela-wrap"><table><thead><tr><th>Matéria-prima</th><th>Un.</th><th>Parte</th><th>Todos</th>${E.skus.map(s => `<th class="n">${h(s.tamanho || s.sku)}</th>`).join('')}<th></th></tr></thead>
      <tbody>${E.linhas.map((l, i) => `<tr>
        <td style="min-width:230px"><input data-i="${i}" data-mp value="${h(mpTxt(l.mp_id))}" placeholder="Clique para escolher"></td>
        <td class="forte">${h(un(l.mp_id).codigo)}</td>
        <td><input data-i="${i}" data-c="parte" value="${h(l.parte)}" list="dl-partes" style="width:100px"></td>
        <td><input data-i="${i}" data-todos inputmode="decimal" placeholder="—" style="width:70px;text-align:right"></td>
        ${E.skus.map(s => `<td class="n"><input data-i="${i}" data-sku="${h(s.sku)}" inputmode="decimal" value="${h(typeof l.q[s.sku] === 'string' ? l.q[s.sku] : numCampo(l.q[s.sku]))}" style="width:64px;text-align:right"></td>`).join('')}
        <td><button type="button" class="btn peq perigo" data-rem="${i}">×</button></td></tr>`).join('')
        || `<tr><td colspan="${E.skus.length + 5}" class="vazio">Nenhuma matéria-prima ainda. Clique em "+ Matéria-prima" ou copie de outro modelo.</td></tr>`}</tbody></table></div>
    <datalist id="dl-partes">${['Blusa', 'Calça', 'Faixa', 'Patch', 'Bordado', 'Embalagem'].map(x => `<option value="${x}">`).join('')}</datalist>
    </fieldset>
    ${pode ? `<div class="total-barra"><div class="acoes"><button class="btn" id="add">+ Matéria-prima</button><button class="btn" id="copiar">Copiar de outro modelo</button></div>
      <div class="acoes"><button class="btn pri" id="salvar">${sujo ? 'Salvar estrutura' : 'Salvo'}</button></div></div>` : ''}`;
  el.querySelector('#voltar').onclick = async () => {
    if (sujo && !await confirmar('Sair sem salvar?', 'Há alterações não salvas na estrutura.', 'Sair sem salvar', 'perigo')) return;
    editando = null; render(el);
  };
  if (!pode) return;
  const marcar = () => { sujo = true; el.querySelector('#salvar').textContent = 'Salvar estrutura'; };
  el.querySelectorAll('[data-mp]').forEach(inp => autocompletar(inp,
    () => cad.mps.filter(m => m.ativo).map(m => ({ valor: m.codigo + ' · ' + m.nome, rotulo: m.codigo + ' · ' + m.nome, sub: [m.unidade, m.categoria].filter(Boolean).join(' · '), m })),
    (o) => { E.linhas[+inp.dataset.i].mp_id = o.m.id; sujo = true; editor(); }));
  el.oninput = (e) => {
    const x = e.target; if (x.dataset.i === undefined) return;
    const l = E.linhas[+x.dataset.i];
    if (x.dataset.sku !== undefined) l.q[x.dataset.sku] = x.value;
    else if (x.dataset.c) l[x.dataset.c] = x.value;
    else if (x.dataset.todos !== undefined) {
      E.skus.forEach(s => { l.q[s.sku] = x.value; const c = el.querySelector(`[data-i="${x.dataset.i}"][data-sku="${CSS.escape(s.sku)}"]`); if (c) c.value = x.value; });
    } else return;
    marcar();
  };
  el.querySelectorAll('[data-rem]').forEach(b => b.onclick = () => { E.linhas.splice(+b.dataset.rem, 1); sujo = true; editor(); });
  el.querySelector('#add').onclick = () => { E.linhas.push({ mp_id: '', parte: '', observacao: '', q: {} }); sujo = true; editor(); };
  el.querySelector('#copiar').onclick = copiar;
  el.querySelector('#salvar').onclick = salvar;
}

function copiar() {
  const E = editando;
  modal({
    titulo: 'Copiar estrutura de outro modelo',
    corpo: `<p>Traz as matérias-primas e quantidades do modelo escolhido, casando pelo tamanho. Depois é só trocar o que for diferente (ex.: a cor do tecido) e salvar.</p>
      <label class="campo">Modelo de origem<select id="orig">${cad.modelos.filter(m => m.chave !== E.chave).map(m => `<option value="${h(m.chave)}">${h(m.chave)} · ${h(nomeModelo(m))}</option>`).join('')}</select></label>`,
    botoes: [{ texto: 'Cancelar' }, { texto: 'Copiar', classe: 'pri', acao: async (el) => {
      const { skus, linhas } = await carregarLinhas(el.querySelector('#orig').value);
      if (!linhas.length) { toast('Esse modelo não tem estrutura.', 'erro'); return false; }
      const porTam = new Map(skus.map(s => [s.tamanho, s.sku]));
      E.linhas = linhas.map(l => ({ ...l, q: Object.fromEntries(E.skus.map(s => [s.sku, l.q[porTam.get(s.tamanho)] ?? ''])) }));
      sujo = true; editor(); toast('Estrutura copiada. Confira e salve.', 'ok');
    } }]
  });
}

async function salvar() {
  const E = editando;
  if (E.linhas.some(l => !l.mp_id)) return toast('Escolha a matéria-prima de todas as linhas (ou remova as vazias).', 'erro');
  const linhas = E.linhas.map(l => ({ mp_id: l.mp_id, parte: l.parte, observacao: l.observacao, quantidades: Object.fromEntries(Object.entries(l.q).filter(([, v]) => String(v).trim() !== '')) }));
  const { data: n, error } = await db.rpc('estrutura_salvar', { p_modelo: E.chave, p_linhas: linhas });
  if (error) return toast(msgErro(error), 'erro');
  limparCache(); toast(`Estrutura salva (${n} linha(s)).`, 'ok');
  await abrir(E.chave);
}
