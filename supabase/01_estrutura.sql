-- GRAPPLE SPORT — pedidos do Tiny → agregador de produção → lotes
-- Projeto Supabase PROJETOS, schema "grapple". Mesmo padrão dos apps KLINIK / YAZFIT.
-- Substitui a primeira versão (orçamentos próprios), que só tinha dados de teste.

drop schema if exists grapple cascade;
create schema grapple;
grant usage on schema grapple to authenticated;

create type grapple.pedido_tipo as enum ('CLIENTE', 'ESTOQUE');
create type grapple.pedido_situacao as enum ('ATIVO', 'ENTREGUE', 'CANCELADO');
create type grapple.lote_situacao as enum ('EM_PRODUCAO', 'CONCLUIDO', 'CANCELADO');

-- ---------- Acesso ----------
create table grapple.usuarios (
  id uuid primary key references auth.users(id) on delete cascade,
  nome text not null,
  email text not null,
  perfis text[] not null default '{consulta}',
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
comment on table grapple.usuarios is 'Quem acessa o app da Grapple. Perfis: admin, supervisor, comercial, pcp, producao, cadastros, consulta.';

create table grapple.auditoria (
  id bigint generated always as identity primary key,
  em timestamptz not null default now(),
  usuario text, tabela text, operacao text, registro_id uuid, dados jsonb
);
create table grapple.contadores (chave text primary key, valor integer not null default 0);

-- ---------- Catálogo ----------
create table grapple.tamanhos (
  codigo text primary key,
  familia text not null,
  ordem integer not null default 99
);
comment on table grapple.tamanhos is 'Família: A = adulto (A0–A6), M = infantil (B2, M00–M4), F = feminino, * = letras (P, M, G…).';

create table grapple.modelos (
  chave text primary key,
  nome text not null,
  cor text,
  categoria text,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
comment on table grapple.modelos is 'Modelo + cor = SKU sem o tamanho (o tamanho vira A*, M*…). Ex.: KPP-M* = kimono patch infantil preto. O lote de produção é sempre de um modelo.';

create table grapple.skus (
  sku text primary key,
  modelo_chave text not null references grapple.modelos(chave) on update cascade,
  tamanho text,
  descricao text,
  gtin text,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
create index on grapple.skus (modelo_chave);

create table grapple.clientes (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  documento text,
  endereco text, cidade text, uf text, cep text, telefone text, email text, observacao text,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
create unique index clientes_documento on grapple.clientes (regexp_replace(documento, '\D', '', 'g')) where documento is not null;

create table grapple.etapas (
  codigo text primary key,
  nome text not null,
  ordem integer not null,
  ativo boolean not null default true
);
comment on table grapple.etapas is 'Etapas que o lote percorre depois do corte, na ordem. Editável.';

-- ---------- Pedidos (vindos do Tiny) ----------
create table grapple.pedidos (
  id uuid primary key default gen_random_uuid(),
  origem text not null default 'TINY',
  numero text not null,
  tipo grapple.pedido_tipo not null default 'CLIENTE',
  cliente_id uuid references grapple.clientes(id) on delete set null,
  cliente_nome text not null,
  data date,
  previsao_entrega date,
  validade_dias integer,
  total_itens numeric(12,2),
  frete numeric(12,2) not null default 0,
  desconto numeric(12,2) not null default 0,
  total numeric(12,2),
  observacoes text,
  situacao grapple.pedido_situacao not null default 'ATIVO',
  entregue_em timestamptz,
  cancelado_em timestamptz,
  motivo_cancelamento text,
  arquivo_nome text,
  criado_em timestamptz not null default now(),
  criado_por text,
  unique (origem, numero)
);
comment on table grapple.pedidos is 'Pedido/proposta importado do PDF do Tiny (origem TINY) ou lançado à mão para estoque (origem MANUAL).';
create index on grapple.pedidos (cliente_id);

create table grapple.pedido_itens (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references grapple.pedidos(id) on delete cascade,
  ordem integer not null default 1,
  sku text not null references grapple.skus(sku) on update cascade,
  descricao text,
  quantidade integer not null check (quantidade > 0),
  unidade text default 'UN',
  preco_unitario numeric(12,2),
  total numeric(12,2)
);
create index on grapple.pedido_itens (pedido_id);
create index on grapple.pedido_itens (sku);

-- ---------- Lotes de produção ----------
create table grapple.lotes (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique,
  modelo_chave text not null references grapple.modelos(chave) on update cascade,
  etapa_codigo text not null references grapple.etapas(codigo) on update cascade,
  situacao grapple.lote_situacao not null default 'EM_PRODUCAO',
  previsao date,
  observacao text,
  criado_em timestamptz not null default now(),
  criado_por text,
  concluido_em timestamptz,
  cancelado_em timestamptz,
  motivo_cancelamento text
);
comment on table grapple.lotes is 'Lote de produção de um modelo (todos os tamanhos), montado no corte juntando o saldo de vários pedidos.';
create index on grapple.lotes (modelo_chave);
create index on grapple.lotes (etapa_codigo);

create table grapple.lote_itens (
  id uuid primary key default gen_random_uuid(),
  lote_id uuid not null references grapple.lotes(id) on delete cascade,
  sku text not null references grapple.skus(sku) on update cascade,
  pedido_item_id uuid references grapple.pedido_itens(id),
  quantidade integer not null check (quantidade > 0)
);
comment on column grapple.lote_itens.pedido_item_id is 'De qual pedido saem estas peças. Vazio = peças a mais para o estoque.';
create index on grapple.lote_itens (lote_id);
create index on grapple.lote_itens (pedido_item_id);
create index on grapple.lote_itens (sku);

create table grapple.lote_historico (
  id bigint generated always as identity primary key,
  lote_id uuid not null references grapple.lotes(id) on delete cascade,
  etapa_codigo text,
  evento text not null,
  em timestamptz not null default now(),
  usuario text,
  observacao text
);
create index on grapple.lote_historico (lote_id);

-- ---------- Dados iniciais ----------
insert into grapple.tamanhos(codigo, familia, ordem) values
  ('B2','M',1),('M000','M',2),('M00','M',3),('M0','M',4),('M1','M',5),('M2','M',6),('M3','M',7),('M4','M',8),
  ('F1','F',11),('F2','F',12),('F3','F',13),('F4','F',14),
  ('A0','A',21),('A1','A',22),('A2','A',23),('A3','A',24),('A4','A',25),('A5','A',26),('A6','A',27),
  ('PP','*',31),('P','*',32),('M','M',33),('G','*',34),('GG','*',35),('XG','*',36),('XGG','*',37),('UN','*',40);

-- Etapas provisórias (o cliente ainda vai definir): editar em Cadastros › Etapas
insert into grapple.etapas(codigo, nome, ordem) values
  ('CORTE','Corte',1),('COSTURA','Costura',2),('ACABAMENTO','Acabamento',3),('EMBALAGEM','Embalagem',4);
