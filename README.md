# GRAPPLE SPORT — Gestão (orçamentos e pedidos)

App web (HTML + JavaScript puro, sem build) publicado no GitHub Pages em **https://grapple.gutgestao.com.br**, com banco no Supabase (projeto **PROJETOS**, schema **`grapple`**). Mesmo padrão dos apps KLINIK e YAZFIT.

A Grapple produz kimonos e uniformes esportivos de dois jeitos:
- **Cliente** — uniforme personalizado para uma empresa, academia ou equipe (um modelo para o grupo, com grade de tamanhos; não é por pessoa).
- **Estoque** — produção para a loja própria.

## Fluxo
1. **Orçamento** (Kanban): Em elaboração → Enviado → Aprovado → **Virar pedido**. Pode sair para **Recusado** (com motivo) ou **Cancelado**.
   - Numeração: `ORC-AAAA-0001` (cliente) e `EST-AAAA-0001` (estoque).
   - Cada item tem **grade de tamanhos** (A0–A6, M000–M4, F1–F4, PP–XGG…), com preço opcional por tamanho, e **personalizações** (bordado, patch, silk, sublimação, DTF) com posição e valor a mais por peça.
   - Cada vez que salva, gera uma nova **revisão** e volta para "Em elaboração". Para orçamento de cliente, "Enviado" e "Aprovado" exigem o PDF da revisão atual.
   - Produção para estoque não precisa de cliente nem PDF.
   - **Duplicar** cria um orçamento novo com os mesmos itens (recompra, repetir produção).
2. **Pedido**: cada tamanho da grade vira uma linha (produto × cor × tamanho). Essas linhas são o saldo que as **ordens de produção** (próxima etapa) vão consumir. Cancelar o pedido devolve o orçamento para "Aprovado".
3. **Painel**: funil, conversão (quantidade e valor), motivos de recusa, orçamentos por validade e pedidos em andamento.

## Perfis
| Perfil | Pode |
|---|---|
| admin | tudo, inclusive usuários |
| supervisor | cancelar pedidos, ver auditoria |
| comercial | orçamentos, pedidos, clientes |
| cadastros | produtos, tecidos, cores, tamanhos, vendedores, formas de pagamento |
| producao | (ordens de produção — próxima etapa) |
| financeiro | — |
| consulta | só leitura |

## Primeiro acesso
1. No Supabase: **Settings › Data API › Exposed schemas** → incluir `grapple`.
2. Abra o app, clique em **Criar conta**, confirme pelo e-mail e entre.
3. Como ainda não há administrador, a tela oferece **Tornar-me administrador**.
4. Em **Usuários**, crie os demais (senha inicial 123456).
5. Preencha os dados da empresa no PDF em `js/config.js` (campos `[PREENCHER]`).

## Estrutura
```
index.html              página única
css/app.css             estilos (inclui o documento impresso do orçamento e do pedido)
js/config.js            URL e chave pública do Supabase; dados da empresa no PDF do orçamento
js/app.js               login, menu e rotas
js/util.js              utilidades, modal, impressão, cadastros em cache
js/telas/*.js           uma tela por arquivo
supabase/*.sql          estrutura do banco (tabelas, funções, views, RLS)
```

As regras de negócio ficam no banco (funções `grapple.*`, com checagem de perfil); o front só chama essas funções e lê as views `v_*`. Orçamentos e pedidos **não** aceitam escrita direta nas tabelas. PDFs são gerados pela impressão do navegador ("Salvar como PDF").

## Publicação
Branch `main` publicada pelo GitHub Pages a partir da raiz. Domínio: registro **CNAME** `grapple` → `facsimprojetos-cloud.github.io` no DNS de `gutgestao.com.br` (arquivo `CNAME` na raiz). A cada publicação, atualize `VERSAO` em `js/app.js` e o `?v=` no `index.html`.
