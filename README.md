# CRESCER GRUPO — Pedidos do Tiny, produção e suprimentos

App web (HTML + JavaScript puro, sem build) para GitHub Pages em **https://grapple.gutgestao.com.br**, com banco no Supabase (projeto **PROJETOS**, schema **`grapple`**). Mesmo padrão dos apps KLINIK e YAZFIT. (O nome técnico `grapple` do schema, do repositório e do endereço ficou da primeira versão, quando a empresa se chamava Grapple Sport.)

## A ideia: agregador de produção
Os pedidos chegam do Tiny (ERP) com **SKU + quantidade**. Em vez de produzir pedido a pedido, o sistema **soma o saldo de todos os pedidos por modelo** e o PCP monta um **lote de produção** a partir do corte (ex.: 10 clientes pedindo o mesmo kimono → um lote de 100 peças). O lote caminha pelas etapas até o fim, e cada peça continua amarrada ao pedido de onde veio.

## Fluxo
1. **Pedidos** — arraste o PDF da *Proposta Comercial* / *Pedido* exportado do Tiny. O app lê número, cliente (CNPJ, endereço, telefone), itens (SKU, quantidade, preço), frete e total; você confere e importa. O cliente é cadastrado sozinho (pelo CNPJ). SKU novo também.
   - Mesmo número importado de novo: avisa e só deixa substituir se nenhuma peça estiver em lote.
   - **Produção para estoque**: lançamento manual por modelo e grade (vira um pedido do tipo Estoque).
2. **Montar lote** (agregador) — cartões por modelo + cor com o saldo de cada tamanho somando os pedidos ativos. Ao montar, marca os pedidos que entram (pode produzir só parte), acrescenta peças a mais para o estoque e cria o lote. Sai a **ficha do lote**: grade para o corte, composição por pedido (para separar na embalagem) e quadro de etapas.
3. **Lotes de produção** — quadro por etapa (arrastar), histórico de movimentos, concluir. Cancelar o lote devolve as peças ao saldo dos pedidos.
4. **Pedido** mostra por SKU quanto está em lote, quanto está pronto e o que falta; situação: Aguardando lote → Parcial → Em produção → Pronto → Entregue.

## SKU → modelo
`SKU = base + tamanho + variação`. O **modelo** (= modelo + cor, a chave do lote) é o SKU com o tamanho trocado pela família:

| SKU | Modelo | Tamanho |
|---|---|---|
| `KPP-M0` | `KPP-M*` (kimono patch infantil preto) | M0 |
| `KPA-A1-RIPSTOP` | `KPA-A*-RIPSTOP` | A1 |
| `TRA-KPP-B2` | `TRA-KPP-M*` (B2 é da família infantil) | B2 |

Famílias: **A** adulto (A0–A6), **M** infantil (B2, M000–M4), **F** feminino, **\*** letras. Isso separa códigos repetidos entre adulto e infantil (`BPL-A0` blusa adulta lisa × `BPL-M0` blusa bandeira infantil). O catálogo inicial (82 modelos, 487 SKUs) veio da planilha "GTIN produtos" (`supabase/03_catalogo.sql`).

## Perfis
| Perfil | Pode |
|---|---|
| admin | tudo, inclusive usuários |
| supervisor | reabrir lote concluído, ver auditoria |
| comercial | importar pedidos, entregar, cancelar |
| pcp | montar e cancelar lotes |
| producao | mover lotes entre etapas e concluir |
| cadastros | modelos, SKUs, etapas, tamanhos, clientes |
| consulta | só leitura |

## Primeiro acesso
1. No Supabase: **Settings › Data API › Exposed schemas** → incluir `grapple`.
2. Abra o app, **Criar conta**, confirme pelo e-mail e entre → **Tornar-me administrador**.
3. Em **Usuários**, crie os demais (senha inicial 123456).
4. Em **Cadastros › Etapas**, ajuste as etapas reais (hoje: Corte, Costura, Acabamento, Embalagem — provisórias).

## Estrutura
```
index.html, css/app.css   página única e estilos (inclui ficha do lote e pedido impressos)
js/config.js              URL e chave pública do Supabase
js/app.js                 login, menu e rotas
js/util.js                utilidades, modal, impressão, cadastros em cache
js/tiny.js                leitor do PDF de proposta/pedido do Tiny (pdf.js)
js/telas/*.js             pedidos, agregador (montar lote), lotes, painel, cadastros, usuários
vendor/pdfjs/             pdf.js 6.2.108 (Apache-2.0), servido pelo próprio site
supabase/*.sql            01 estrutura · 02 funções, views e RLS · 03 catálogo inicial
```
As regras ficam no banco (funções `grapple.*` com checagem de perfil). Pedidos e lotes **não** aceitam escrita direta nas tabelas, só pelas funções. Impressões pelo "Salvar como PDF" do navegador.

## Publicação
Branch `main` publicada pelo GitHub Pages a partir da raiz. Domínio: registro **CNAME** `grapple` → `facsimprojetos-cloud.github.io` no DNS de `gutgestao.com.br`. A cada publicação, atualize `VERSAO` em `js/app.js` e o `?v=` no `index.html`.
