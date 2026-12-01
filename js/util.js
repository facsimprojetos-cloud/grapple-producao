// Utilidades compartilhadas
export const h = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const num = (n, d = 0) => (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
export const moeda = (n) => (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function data(d) {
  if (!d) return '';
  const s = String(d);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const dt = new Date(s);
  return isNaN(dt) ? s : dt.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}
export function dataHora(d) {
  if (!d) return '';
  const dt = new Date(d);
  return isNaN(dt) ? String(d) : dt.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
}
export function hojeISO() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}
export function token() {
  const a = new Uint8Array(16); crypto.getRandomValues(a);
  return Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
}

export function toast(msg, tipo = '') {
  const raiz = document.getElementById('toast-raiz');
  const t = document.createElement('div');
  t.className = 'toast ' + tipo; t.textContent = msg;
  raiz.appendChild(t);
  setTimeout(() => t.remove(), tipo === 'erro' ? 7000 : 3500);
}

export function chip(texto, tipo = '') { return `<span class="chip ${tipo}">${h(texto)}</span>`; }

// Traduz mensagens do Postgres/PostgREST para o usuário
export function msgErro(e) {
  const m = (e && (e.message || e.details || e.hint)) || String(e);
  if (/JWT expired/i.test(m)) return 'Sua sessão expirou. Recarregue a página e entre novamente.';
  if (/permission denied/i.test(m)) return 'Você não tem permissão para esta ação.';
  if (/duplicate key/i.test(m)) return 'Já existe um registro com esse valor.';
  return m;
}

// Chama uma função do banco; mostra erro e devolve null em caso de falha
export async function chamar(db, fn, params, { silencioso = false } = {}) {
  const { data, error } = await db.rpc(fn, params);
  if (error) { if (!silencioso) toast(msgErro(error), 'erro'); return null; }
  return data ?? true;
}

export async function ler(consulta) {
  const { data, error } = await consulta;
  if (error) { toast(msgErro(error), 'erro'); throw error; }
  return data || [];
}

// ---------- Modal ----------
export function modal({ titulo, corpo, botoes = [], largo = false, aoAbrir }) {
  const raiz = document.getElementById('modal-raiz');
  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo';
  fundo.innerHTML = `<div class="modal ${largo ? 'largo' : ''}" role="dialog" aria-modal="true">
    <div class="modal-cab"><h2>${h(titulo)}</h2><button type="button" data-fechar aria-label="Fechar">×</button></div>
    <div class="modal-corpo">${corpo}</div>
    <div class="modal-rod"></div></div>`;
  const fechar = () => fundo.remove();
  fundo.querySelector('[data-fechar]').onclick = fechar;
  fundo.addEventListener('mousedown', (e) => { if (e.target === fundo) fechar(); });
  const rod = fundo.querySelector('.modal-rod');
  botoes.forEach(b => {
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'btn ' + (b.classe || ''); el.textContent = b.texto;
    el.onclick = async () => {
      if (!b.acao) return fechar();
      el.disabled = true;
      try { const r = await b.acao(fundo, fechar); if (r !== false && b.fecha !== false) fechar(); }
      finally { el.disabled = false; }
    };
    rod.appendChild(el);
  });
  if (!botoes.length) rod.remove();
  raiz.appendChild(fundo);
  aoAbrir && aoAbrir(fundo, fechar);
  fundo.querySelector('input,select,textarea')?.focus();
  return { el: fundo, fechar };
}

export function confirmar(titulo, texto, textoBotao = 'Confirmar', classe = 'pri') {
  return new Promise(res => {
    let ok = false;
    const m = modal({ titulo, corpo: `<p>${texto}</p>`, botoes: [
      { texto: 'Cancelar' },
      { texto: textoBotao, classe, acao: () => { ok = true; } }
    ]});
    const obs = new MutationObserver(() => { if (!document.body.contains(m.el)) { obs.disconnect(); res(ok); } });
    obs.observe(document.getElementById('modal-raiz'), { childList: true });
  });
}

// Pede um texto (ex.: motivo de exclusão). Devolve o texto ou null se cancelar.
export function pedirTexto(titulo, texto, { rotulo = 'Motivo', minimo = 3, botao = 'Confirmar', classe = 'perigo', valor = '' } = {}) {
  return new Promise(res => {
    let resultado = null;
    const m = modal({ titulo, corpo: `<p>${texto}</p><label class="campo">${h(rotulo)}<input id="pt-txt" value="${h(valor)}"></label>`, botoes: [
      { texto: 'Cancelar' },
      { texto: botao, classe, acao: (el) => {
        const v = el.querySelector('#pt-txt').value.trim();
        if (v.length < minimo) { toast(`${rotulo}: mínimo de ${minimo} caracteres.`, 'erro'); return false; }
        resultado = v;
      } }
    ]});
    const obs = new MutationObserver(() => { if (!document.body.contains(m.el)) { obs.disconnect(); res(resultado); } });
    obs.observe(document.getElementById('modal-raiz'), { childList: true });
  });
}

export function formDados(form) {
  const o = {};
  new FormData(form).forEach((v, k) => { o[k] = typeof v === 'string' ? v.trim() : v; });
  return o;
}

export function opcoes(lista, valor, rotulo = 'nome', id = 'id', vazio = 'Selecione…') {
  return (vazio !== null ? `<option value="">${h(vazio)}</option>` : '') +
    lista.map(x => `<option value="${h(x[id])}" ${String(x[id]) === String(valor ?? '') ? 'selected' : ''}>${h(x[rotulo])}</option>`).join('');
}

// ---------- Cadastros em cache ----------
const cache = {};
export async function cadastros(db, forcar = false) {
  if (!forcar && cache.v && Date.now() - cache.t < 60000) return cache.v;
  const [clientes, modelos, skus, tamanhos, etapas, unidades, fornecedores, mps] = await Promise.all([
    ler(db.from('clientes').select('*').order('nome')),
    ler(db.from('modelos').select('*').order('chave')),
    ler(db.from('skus').select('*').order('sku').limit(5000)),
    ler(db.from('tamanhos').select('*').order('ordem')),
    ler(db.from('etapas').select('*').order('ordem')),
    ler(db.from('unidades').select('*').order('codigo')),
    ler(db.from('fornecedores').select('*').order('nome')),
    ler(db.from('materias_primas').select('*').order('nome')),
  ]);
  cache.v = { clientes, modelos, skus, tamanhos, etapas, unidades, fornecedores, mps, mpMap: new Map(mps.map(m => [m.id, m])), skuMap: new Map(skus.map(s => [s.sku, s])), modMap: new Map(modelos.map(m => [m.chave, m])) };
  cache.t = Date.now();
  return cache.v;
}
export function limparCache() { cache.v = null; }

export const STATUS_PROD = { AGUARDANDO: ['Aguardando lote', 'alerta'], PARCIAL: ['Parcial em lote', 'info'], EM_PRODUCAO: ['Em produção', 'info'],
  PRONTO: ['Pronto', 'ok'], ENTREGUE: ['Entregue', 'ok'], CANCELADO: ['Cancelado', 'erro'] };
export const nomeModelo = (m) => m ? [m.nome, m.cor].filter(Boolean).join(' · ') : '';
export const ordTam = (cad, t) => cad.tamanhos.find(x => x.codigo === t)?.ordem ?? 99;
// linhas: [{parte, tecido, largura, metros}] → tabela com uma linha por parte+tecido e uma coluna por largura de rolo
export function tabelaTecido(linhas, vazio = 'Sem consumo de tecido cadastrado para estes SKUs.') {
  if (!linhas.length) return `<p class="muted peq">${vazio}</p>`;
  const larg = [...new Set(linhas.map(l => Number(l.largura)))].sort();
  const g = new Map();
  linhas.forEach(l => { const k = l.parte + '|' + l.tecido; const r = g.get(k) || { parte: l.parte, tecido: l.tecido, m: {} }; r.m[Number(l.largura)] = (r.m[Number(l.largura)] || 0) + Number(l.metros); g.set(k, r); });
  const fmt = (v) => v == null ? '<span class="muted">—</span>' : v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' m';
  const rows = [...g.values()].sort((a, b) => a.parte.localeCompare(b.parte) || a.tecido.localeCompare(b.tecido));
  return `<table><thead><tr><th>Parte</th><th>Tecido</th>${larg.map(x => `<th class="n">Rolo ${x.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} m</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr><td>${r.parte === 'BLUSA' ? 'Blusa' : 'Calça'}</td><td class="forte">${h(r.tecido)}</td>${larg.map(x => `<td class="n">${fmt(r.m[x])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
// quantidade na unidade da matéria-prima (decimais da unidade)
export function qtd(v, dec = 2, un = '') {
  if (v == null || v === '') return '—';
  const n = Number(v);
  return n.toLocaleString('pt-BR', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + (un ? ' ' + un : '');
}
// número para campo de digitação, com vírgula (as funções do banco aceitam vírgula ou ponto)
export const numCampo = (v) => v == null || v === '' ? '' : String(Number(Number(v).toFixed(4))).replace('.', ',');
export const CATEGORIAS_MP = ['Tecido', 'Aviamento', 'Linha', 'Etiqueta', 'Patch / bordado', 'Embalagem', 'Outros'];
export function somaDias(isoData, n) { const d = new Date(isoData + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); }

// ---------- Impressão ----------
// nomeArquivo: vira o nome sugerido ao "Salvar como PDF" (o navegador usa o título da página)
export function nomeArquivo(partes) {
  return partes.flat().filter(x => x != null && String(x).trim() !== '').map(x => String(x).trim())
    .join(' - ').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').slice(0, 180);
}
export function imprimirHtml(html, nome) {
  const area = document.getElementById('impressao');
  area.className = '';
  area.innerHTML = html;
  const tituloAntes = document.title;
  if (nome) document.title = nome;
  const volta = () => { document.title = tituloAntes; window.removeEventListener('afterprint', volta); };
  window.addEventListener('afterprint', volta);
  setTimeout(() => window.print(), 300);
}

export function cabecalhoDoc(titulo, linha2) {
  return `<div class="topo"><div class="logo">GRAPPLE<small>SPORT</small></div>
    <div class="tit"><b>${h(titulo)}</b>${h(linha2 || '')}</div></div>`;
}

// ---------- Lista suspensa com busca (abre ao clicar, filtra ao digitar) ----------
// fonte(): [{valor, rotulo, sub}] · aoEscolher(item)
let caixaAberta = null;
function fecharCaixa() { caixaAberta?.remove(); caixaAberta = null; }
document.addEventListener('mousedown', (e) => { if (caixaAberta && !e.target.closest('.ac-caixa') && !e.target.closest('[data-ac]')) fecharCaixa(); });
window.addEventListener('scroll', (e) => { if (caixaAberta && !e.target.closest?.('.ac-caixa')) fecharCaixa(); }, true);
export function autocompletar(input, fonte, aoEscolher) {
  if (!input || input.readOnly || input.disabled) return;
  input.dataset.ac = '1'; input.setAttribute('autocomplete', 'off');
  const abrir = () => {
    fecharCaixa();
    const t = input.value.trim().toLowerCase();
    const todos = fonte();
    let lista = todos.filter(x => !t || (x.rotulo + ' ' + (x.sub || '')).toLowerCase().includes(t));
    if (!lista.length && t) lista = todos; // nada bateu: mostra tudo
    const r = input.getBoundingClientRect();
    const cx = document.createElement('div');
    cx.className = 'ac-caixa';
    cx.style.cssText = `left:${r.left + window.scrollX}px;top:${r.bottom + window.scrollY + 2}px;min-width:${Math.max(r.width, 240)}px`;
    cx.innerHTML = `<div class="ac-info">${lista.length} opção(ões)${t ? ' · filtrando por "' + h(input.value.trim()) + '"' : ''}</div>` +
      (lista.slice(0, 80).map((x, i) => `<button type="button" data-i="${i}"><b>${h(x.rotulo)}</b>${x.sub ? `<small>${h(x.sub)}</small>` : ''}</button>`).join('') || '<div class="ac-info">Nenhum cadastro. Pode digitar livremente.</div>');
    cx.querySelectorAll('button').forEach(b => b.onmousedown = (e) => { e.preventDefault(); const it = lista[+b.dataset.i]; input.value = it.valor; fecharCaixa(); aoEscolher && aoEscolher(it); });
    document.body.appendChild(cx); caixaAberta = cx;
  };
  input.addEventListener('focus', abrir);
  input.addEventListener('click', abrir);
  input.addEventListener('input', abrir);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') fecharCaixa();
    if (e.key === 'Enter' && caixaAberta) { const b = caixaAberta.querySelector('button'); if (b) { e.preventDefault(); b.dispatchEvent(new MouseEvent('mousedown')); } }
    if (e.key === 'Tab') fecharCaixa();
  });
}
