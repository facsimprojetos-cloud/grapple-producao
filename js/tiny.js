// Leitor do PDF de "Proposta Comercial" / "Pedido" exportado do Tiny ERP.
// Usa as posições do texto (pdf.js): as colunas da tabela de itens são achadas pelo cabeçalho (Item, SKU, Qtd, Un, Preço un, Total).
// Funciona no navegador e no Node (o pdf.js é passado como parâmetro).

const num = (s) => { const v = String(s ?? '').trim(); if (!v) return null; return Number(v.replace(/\./g, '').replace(',', '.')); };
const limpa = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const TOL = 3; // tolerância de alinhamento vertical (pontos)

async function textos(pdfjs, dados) {
  const doc = await pdfjs.getDocument({ data: dados, isEvalSupported: false }).promise;
  const paginas = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const tc = await (await doc.getPage(p)).getTextContent();
    paginas.push(tc.items.filter(i => i.str && i.str.trim()).map(i => ({ s: i.str.trim(), x: i.transform[4], y: i.transform[5], w: i.width || 0, p })));
  }
  return paginas;
}

// agrupa em linhas (mesmo y), de cima para baixo, esquerda para direita
function linhas(itens) {
  const ord = [...itens].sort((a, b) => b.y - a.y || a.x - b.x);
  const out = [];
  ord.forEach(i => { const l = out.find(l => Math.abs(l.y - i.y) <= TOL); if (l) l.itens.push(i); else out.push({ y: i.y, itens: [i] }); });
  out.forEach(l => { l.itens.sort((a, b) => a.x - b.x); l.texto = l.itens.map(i => i.s).join(' '); });
  return out;
}

export async function lerPropostaTiny(pdfjs, dados) {
  const paginas = await textos(pdfjs, dados);
  const todas = paginas.flat();
  const L = linhas(paginas[0] || []);
  const achar = (re) => L.findIndex(l => re.test(l.texto));
  const r = { origem: 'TINY', numero: null, tipo_documento: null, cliente: {}, observacoes: '', data: null, validade_dias: null,
    total_itens: null, frete: null, desconto: null, total: null, itens: [], avisos: [] };

  // número
  for (const l of L) {
    const m = l.texto.match(/(Proposta Comercial|Pedido(?: de [Vv]enda)?|Orçamento)\s*N[ºo°.]*\s*([\w\-\/]+)/i);
    if (m) { r.tipo_documento = limpa(m[1]); r.numero = m[2]; break; }
  }
  // cliente: linha depois de "Para"
  const iPara = achar(/^Para$/i);
  if (iPara >= 0 && L[iPara + 1]) r.cliente.nome = limpa(L[iPara + 1].texto);
  // bloco de endereço
  const iEnd = achar(/^Endere[çc]o do Cliente/i);
  const iItens = achar(/^Itens de produto/i);
  if (iEnd >= 0) {
    const fim = iItens > iEnd ? iItens : L.length;
    const bloco = [];
    for (let i = iEnd + 1; i < fim; i++) {
      // as linhas do quadro de endereço ficam mais à direita (x≈32); as de fora (x≈28) são observações (ex.: prazo)
      if (L[i].itens[0].x < L[iEnd].itens[0].x - 1.5) { r.observacoes = limpa([r.observacoes, L[i].texto].join(' ')); continue; }
      bloco.push(limpa(L[i].texto));
    }
    bloco.forEach(t => {
      let m;
      if (/^\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}$|^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/.test(t)) r.cliente.documento = t;
      else if ((m = t.match(/^(Celular|Fone|Telefone|Tel\.?)\s*:\s*(.+)$/i))) r.cliente.telefone = [r.cliente.telefone, m[2]].filter(Boolean).join(' / ');
      else if ((m = t.match(/^E-?mail\s*:\s*(.+)$/i))) r.cliente.email = m[1];
      else if ((m = t.match(/^(.+?)\s*-\s*([\d.]{5,6}-?\d{3}),?\s*([A-Z]{2})$/))) { r.cliente.cidade = m[1]; r.cliente.cep = m[2]; r.cliente.uf = m[3]; }
      else r.cliente.endereco = [r.cliente.endereco, t].filter(Boolean).join(', ');
    });
  }

  // itens: por página, a partir do cabeçalho da tabela
  let cols = null;
  paginas.forEach(pg => {
    const PL = linhas(pg);
    const cab = PL.find(l => l.itens.some(i => /^SKU$|^C[óo]digo$/i.test(i.s)) && l.itens.some(i => /^Qtd/i.test(i.s)));
    if (cab) {
      const x = (re) => cab.itens.find(i => re.test(i.s))?.x;
      cols = { y: cab.y, item: x(/^(Item|Descri)/i), sku: x(/^SKU$|^C[óo]digo$/i), qtd: x(/^Qtd/i), un: x(/^Un/i), preco: x(/^Pre[çc]o/i), total: x(/^Total$/i) };
    }
    if (!cols) return;
    const topo = cab ? cab.y - TOL : Infinity;
    const rodape = PL.find(l => l.y < topo && /^(N[úu]mero de itens|Soma das quantidades|Total dos itens)/i.test(l.texto));
    const base = rodape ? rodape.y + TOL : -Infinity;
    const naFaixa = pg.filter(i => i.y < topo && i.y > base);
    const coluna = (i) => {
      const xs = Object.entries(cols).filter(([k, v]) => k !== 'y' && v != null).sort((a, b) => a[1] - b[1]);
      let c = xs[0][0];
      xs.forEach(([k, v]) => { if (i.x + i.w / 2 >= v - 12) c = k; });
      // números alinhados à direita começam antes do cabeçalho: usa o fim do texto
      if (/^[\d.]+,\d+$/.test(i.s)) { const fimX = i.x + i.w; c = xs.reduce((m, [k, v]) => Math.abs(fimX - (v + 20)) < Math.abs(fimX - (cols[m] + 20)) ? k : m, 'qtd'); }
      return c;
    };
    const skus = naFaixa.filter(i => Math.abs(i.x - cols.sku) < 15 && !/^[\d.]+,\d+$/.test(i.s)).sort((a, b) => b.y - a.y);
    skus.forEach((s, k) => {
      const prox = skus[k + 1];
      const mesmaLinha = naFaixa.filter(i => Math.abs(i.y - s.y) <= TOL);
      const val = (c) => mesmaLinha.find(i => i !== s && coluna(i) === c)?.s;
      const descr = naFaixa.filter(i => Math.abs(i.x - cols.item) < 15 && i.y <= s.y + TOL && (!prox || i.y > prox.y + TOL))
        .sort((a, b) => b.y - a.y).map(i => i.s);
      const qtd = num(val('qtd')), preco = num(val('preco')), total = num(val('total'));
      r.itens.push({ sku: s.s.toUpperCase(), descricao: limpa(descr.join(' ')), linhas: descr, quantidade: qtd, unidade: val('un') || 'UN',
        preco_unitario: preco, total: total ?? (qtd != null && preco != null ? Math.round(qtd * preco * 100) / 100 : null) });
    });
  });

  // quadro de totais: cabeçalho "Data | Total dos itens | Frete | ... | Total da proposta" e valores na linha de baixo
  const TL = linhas(todas.filter(i => i.p === paginas.length || true));
  const iTot = TL.findIndex(l => l.itens.some(i => /^Data$/i.test(i.s)) && l.itens.some(i => /^Total d[ao] (proposta|pedido)/i.test(i.s)));
  if (iTot >= 0 && TL[iTot + 1]) {
    const cabs = TL[iTot].itens, vals = TL[iTot + 1].itens;
    vals.forEach(v => {
      const c = cabs.reduce((m, h) => Math.abs((h.x + h.w) - (v.x + v.w)) < Math.abs((m.x + m.w) - (v.x + v.w)) ? h : m);
      const k = /^Data$/i.test(c.s) ? 'data' : /Frete/i.test(c.s) ? 'frete' : /Desconto/i.test(c.s) ? 'desconto' : /Total d[ao] (proposta|pedido)/i.test(c.s) ? 'total' : /Total dos itens/i.test(c.s) ? 'total_itens' : null;
      if (!k) return;
      if (k === 'data') { const m = v.s.match(/(\d{2})\/(\d{2})\/(\d{4})/); if (m) r.data = `${m[3]}-${m[2]}-${m[1]}`; }
      else r[k] = num(v.s);
    });
  }
  const val = TL.find(l => /^Validade da proposta/i.test(l.texto));
  if (val) { const m = val.texto.match(/(\d+)\s*dias?/i); if (m) r.validade_dias = +m[1]; }

  // conferências
  if (!r.numero) r.avisos.push('Não achei o número da proposta.');
  if (!r.cliente.nome) r.avisos.push('Não achei o nome do cliente.');
  if (!r.itens.length) r.avisos.push('Não achei itens. O PDF é uma proposta/pedido do Tiny?');
  r.itens.forEach((it, i) => { if (it.quantidade == null) r.avisos.push(`Item ${i + 1} (${it.sku}): quantidade não lida.`); });
  const soma = r.itens.reduce((a, it) => a + (it.total || 0), 0);
  if (r.total_itens != null && Math.abs(soma - r.total_itens) > 0.05) r.avisos.push(`Soma dos itens (${soma.toFixed(2)}) diferente do total dos itens do PDF (${r.total_itens.toFixed(2)}).`);
  return r;
}
