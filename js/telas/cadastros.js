import { db, tem } from '../app.js';
import { h, moeda, chip, modal, ler, toast, msgErro, limparCache, cadastros, confirmar } from '../util.js';

// Configuração de cada cadastro. pk = chave; campos.tipo: texto | numero | etapas | ref (outra tabela) | lista
const CATEGORIAS = ['Kimono adulto', 'Kimono infantil', 'Calça', 'Calça infantil', 'Blusa', 'Blusa infantil', 'Faixa', 'Acessório'];
const T = {
  modelos: { nome: 'Modelos', pk: 'chave', ordem: 'chave', ativo: true, campos: [
    { k: 'chave', r: 'Código do modelo (SKU sem tamanho, ex.: KPP-M*)', req: true }, { k: 'nome', r: 'Nome', req: true }, { k: 'cor', r: 'Cor' },
    { k: 'categoria', r: 'Categoria', tipo: 'lista', lista: () => CATEGORIAS }],
    cab: ['Código', 'Modelo', 'Cor', 'Categoria', 'SKUs'], col: (x, c) => [h(x.chave), h(x.nome), h(x.cor || ''), h(x.categoria || ''), c.skus.filter(s => s.modelo_chave === x.chave).sort((a, b) => (c.tamanhos.find(t => t.codigo === a.tamanho)?.ordem ?? 99) - (c.tamanhos.find(t => t.codigo === b.tamanho)?.ordem ?? 99)).map(s => s.tamanho || s.sku).join(' ')] },
  skus: { nome: 'SKUs', pk: 'sku', ordem: 'sku', ativo: true, campos: [
    { k: 'sku', r: 'SKU', req: true }, { k: 'modelo_chave', r: 'Modelo', tipo: 'lista', lista: c => c.modelos.map(m => m.chave), req: true },
    { k: 'tamanho', r: 'Tamanho', tipo: 'lista', lista: c => c.tamanhos.map(t => t.codigo) }, { k: 'gtin', r: 'GTIN / EAN' }, { k: 'descricao', r: 'Descrição no Tiny', largo: true }],
    cab: ['SKU', 'Modelo', 'Tam.', 'GTIN', 'Descrição no Tiny'], col: (x, c) => [h(x.sku), h(x.modelo_chave) + `<div class="peq muted">${h([c.modMap.get(x.modelo_chave)?.nome, c.modMap.get(x.modelo_chave)?.cor].filter(Boolean).join(' · '))}</div>`, h(x.tamanho || ''), h(x.gtin || ''), `<span class="peq">${h(x.descricao || '')}</span>`] },
  clientes: { nome: 'Clientes', pk: 'id', ordem: 'nome', ativo: true, perfil: ['cadastros', 'comercial'], campos: [
    { k: 'nome', r: 'Nome', req: true }, { k: 'documento', r: 'CNPJ / CPF' }, { k: 'telefone', r: 'Telefone' }, { k: 'email', r: 'E-mail' },
    { k: 'endereco', r: 'Endereço', largo: true }, { k: 'cidade', r: 'Cidade' }, { k: 'uf', r: 'UF' }, { k: 'cep', r: 'CEP' }, { k: 'observacao', r: 'Observação', largo: true }],
    cab: ['Cliente', 'Documento', 'Telefone', 'Cidade'], col: x => [h(x.nome), h(x.documento || ''), h(x.telefone || ''), h([x.cidade, x.uf].filter(Boolean).join('/'))] },
  fornecedores: { nome: 'Fornecedores', pk: 'id', ordem: 'nome', ativo: true, perfil: ['cadastros', 'compras'], campos: [
    { k: 'nome', r: 'Nome', req: true }, { k: 'documento', r: 'CNPJ / CPF' }, { k: 'contato', r: 'Contato' }, { k: 'telefone', r: 'Telefone / WhatsApp' },
    { k: 'email', r: 'E-mail' }, { k: 'observacao', r: 'Observação', largo: true }],
    cab: ['Fornecedor', 'Documento', 'Contato', 'Telefone'], col: x => [h(x.nome), h(x.documento || ''), h(x.contato || ''), h(x.telefone || '')] },
  unidades: { nome: 'Unidades de medida', pk: 'codigo', ordem: 'codigo', campos: [
    { k: 'codigo', r: 'Sigla (ex.: M, UN, KG)', req: true }, { k: 'nome', r: 'Nome', req: true }, { k: 'decimais', r: 'Casas decimais (0 a 4)', tipo: 'numero', req: true }],
    cab: ['Sigla', 'Unidade', 'Casas decimais'], col: x => [h(x.codigo), h(x.nome), x.decimais] },
  etapas: { nome: 'Etapas de produção', pk: 'codigo', ordem: 'ordem', ativo: true, campos: [
    { k: 'codigo', r: 'Código (sem espaço, ex.: BORDADO)', req: true }, { k: 'nome', r: 'Nome', req: true }, { k: 'ordem', r: 'Ordem', tipo: 'numero', req: true }],
    cab: ['Ordem', 'Etapa', 'Código'], col: x => [x.ordem, h(x.nome), h(x.codigo)] },
  tamanhos: { nome: 'Tamanhos', pk: 'codigo', ordem: 'ordem', campos: [{ k: 'codigo', r: 'Tamanho', req: true },
    { k: 'familia', r: 'Família (A adulto, M infantil, F feminino, * letras)', tipo: 'lista', lista: () => ['A', 'M', 'F', '*'], req: true }, { k: 'ordem', r: 'Ordem de exibição', tipo: 'numero' }],
    cab: ['Tamanho', 'Família', 'Ordem'], col: x => [h(x.codigo), h(x.familia), x.ordem] },
};
let aba = 'modelos';
let busca = '';

const podeEditar = (t) => !t.leitura && (t.perfil || ['cadastros']).some(p => tem(p));

export async function render(el) {
  const t = T[aba], c = await cadastros(db, true);
  const lista = (await ler(db.from(t.fonte || aba).select('*').order(t.ordem))).filter(x => !busca || JSON.stringify(t.col(x, c)).toLowerCase().includes(busca.toLowerCase()));
  const ed = podeEditar(t);
  const chave = x => Array.isArray(t.pk) ? t.pk.map(k => x[k]).join('|') : x[t.pk];
  el.innerHTML = `
    <div class="cab"><div><h1>Cadastros</h1><p>${ed ? 'Você pode incluir e alterar este cadastro.' : 'Consulta (sem permissão de edição).'}</p></div>
      ${ed ? '<button class="btn acento" id="novo">+ Novo</button>' : ''}</div>
    <div class="abas">${Object.entries(T).map(([k, v]) => `<button data-a="${k}" class="${aba === k ? 'ativo' : ''}">${v.nome}</button>`).join('')}</div>
    <div class="filtros"><label class="campo">Buscar<input id="busca" value="${h(busca)}"></label></div>
    <div class="tabela-wrap"><table><thead><tr>${t.cab.map(x => `<th>${x}</th>`).join('')}${t.ativo ? '<th>Status</th>' : ''}${ed ? '<th></th>' : ''}</tr></thead>
      <tbody>${lista.map(x => `<tr>${t.col(x, c).map(v => `<td>${v}</td>`).join('')}${t.ativo ? `<td>${x.ativo ? chip('Ativo', 'ok') : chip('Inativo', 'erro')}</td>` : ''}
        ${ed ? `<td><div class="acoes">${t.semEditar ? '' : `<button class="btn peq" data-ed="${h(chave(x))}">Editar</button>`}<button class="btn peq perigo" data-del="${h(chave(x))}">🗑</button></div></td>` : ''}</tr>`).join('')
        || `<tr><td colspan="9" class="vazio">Nenhum registro.</td></tr>`}</tbody></table></div>`;
  el.querySelectorAll('[data-a]').forEach(b => b.onclick = () => { aba = b.dataset.a; busca = ''; render(el); });
  el.querySelector('#busca').onchange = (e) => { busca = e.target.value; render(el); };
  el.querySelector('#novo')?.addEventListener('click', () => form(null, c, () => render(el)));
  el.querySelectorAll('[data-ed]').forEach(b => b.onclick = () => form(lista.find(x => String(chave(x)) === b.dataset.ed), c, () => render(el)));
  el.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    const x = lista.find(r => String(chave(r)) === b.dataset.del);
    if (!await confirmar('Excluir', `Excluir este registro de ${t.nome}?`, 'Excluir', 'perigo')) return;
    let q = db.from(aba).delete();
    (Array.isArray(t.pk) ? t.pk : [t.pk]).forEach(k => { q = q.eq(k, x[k]); });
    const { error } = await q;
    if (error) return toast(/foreign key|violates/i.test(error.message) ? 'Este registro já foi usado e não pode ser excluído.' + (t.ativo ? ' Desmarque "Ativo" para escondê-lo.' : '') : msgErro(error), 'erro');
    limparCache(); toast('Excluído.', 'ok'); render(el);
  });
}

function campo(f, v, c) {
  const val = v?.[f.k];
  if (f.tipo === 'ref') return `<label class="campo">${f.r}<select name="${f.k}" ${f.req ? 'required' : ''}><option value="">Selecione…</option>${f.ref(c).map(o => `<option value="${o.id}" ${o.id === val ? 'selected' : ''}>${h(typeof f.rot === 'function' ? f.rot(o) : o[f.rot])}</option>`).join('')}</select></label>`;
  if (f.tipo === 'sel') return `<label class="campo">${f.r}<select name="${f.k}" ${f.req ? 'required' : ''}>${f.opcoes.map(([k, r]) => `<option value="${k}" ${k === val ? 'selected' : ''}>${h(r)}</option>`).join('')}</select></label>`;
  const dl = f.tipo === 'lista' ? `<datalist id="dl-${f.k}">${f.lista(c).map(x => `<option value="${h(x)}">`).join('')}</datalist>` : '';
  return `<label class="campo" ${f.largo ? 'style="grid-column:1/-1"' : ''}>${f.r}<input name="${f.k}" ${f.tipo === 'numero' ? 'type="number" step="0.01" min="0"' : ''} ${f.tipo === 'lista' ? `list="dl-${f.k}"` : ''} value="${h(val ?? '')}" ${f.req ? 'required' : ''}>${dl}</label>`;
}

function form(reg, c, depois) {
  const t = T[aba];
  modal({
    titulo: `${reg ? 'Editar' : 'Novo'} · ${t.nome}`,
    corpo: `<form id="fc" class="grade g2">${t.campos.map(f => campo(f, reg, c)).join('')}
      ${reg && t.ativo ? `<label class="campo"><input type="checkbox" name="ativo" ${reg.ativo ? 'checked' : ''} style="width:auto;min-height:0"> Ativo</label>` : ''}</form>`,
    botoes: [{ texto: 'Cancelar' }, { texto: 'Salvar', classe: 'pri', acao: async (m) => {
      const f = m.querySelector('#fc'); if (!f.reportValidity()) return false;
      const d = {};
      t.campos.forEach(x => {
        const v = f.elements[x.k].value.trim();
        d[x.k] = v === '' ? null : x.tipo === 'numero' ? Number(v.replace(',', '.')) : ['uf', 'sku', 'chave', 'codigo', 'modelo_chave', 'tamanho'].includes(x.k) ? v.toUpperCase() : v;
      });
      if (reg && t.ativo) d.ativo = f.elements.ativo.checked;
      const { error } = reg ? await db.from(aba).update(d).eq(t.pk, reg[t.pk]) : await db.from(aba).insert(d);
      if (error) { toast(msgErro(error), 'erro'); return false; }
      limparCache(); toast('Salvo.', 'ok'); depois();
    } }]
  });
}
