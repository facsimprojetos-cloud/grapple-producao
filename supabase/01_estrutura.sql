-- GRAPPLE SPORT — orçamentos e pedidos
-- Projeto Supabase PROJETOS, schema "grapple". Mesmo padrão do app KLINIK.

create schema if not exists grapple;
grant usage on schema grapple to authenticated;

-- ---------- Tipos ----------
create type grapple.orcamento_tipo as enum ('CLIENTE', 'ESTOQUE');
create type grapple.orcamento_status as enum ('ELABORACAO', 'ENVIADO', 'APROVADO', 'PEDIDO', 'RECUSADO', 'CANCELADO');
create type grapple.item_tipo as enum ('PRODUTO', 'SERVICO', 'FRETE');
create type grapple.personalizacao_tipo as enum ('BORDADO', 'PATCH', 'SILK', 'SUBLIMACAO', 'DTF', 'OUTRO');
create type grapple.pedido_status as enum ('ABERTO', 'EM_PRODUCAO', 'CONCLUIDO', 'CANCELADO');

-- ---------- Acesso ----------
create table grapple.usuarios (
  id uuid primary key references auth.users(id) on delete cascade,
  nome text not null,
  email text not null,
  perfis text[] not null default '{consulta}',
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
comment on table grapple.usuarios is 'Quem acessa o app da Grapple Sport. Perfis: admin, supervisor, comercial, cadastros, producao, financeiro, consulta.';

create table grapple.auditoria (
  id bigint generated always as identity primary key,
  em timestamptz not null default now(),
  usuario text,
  tabela text,
  operacao text,
  registro_id uuid,
  dados jsonb
);

create table grapple.contadores (chave text primary key, valor integer not null default 0);

-- ---------- Cadastros ----------
create table grapple.clientes (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  razao_social text,
  documento text,
  inscricao_estadual text,
  contato text,
  telefone text,
  email text,
  endereco text,
  cidade text,
  uf text,
  observacao text,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
comment on table grapple.clientes is 'Empresas, academias e equipes que compram uniforme personalizado.';

create table grapple.tecidos (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  descricao text
);
create table grapple.cores (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique
);
create table grapple.tamanhos (
  codigo text primary key,
  grupo text not null default 'Vestuário',
  ordem integer not null default 99
);
comment on table grapple.tamanhos is 'Grupo separa as grades: Kimono adulto (A0–A6), Kimono infantil (M000–M4), Kimono feminino (F1–F4), Vestuário (PP–XGG).';

create table grapple.produtos (
  id uuid primary key default gen_random_uuid(),
  referencia text not null unique,
  nome text not null,
  categoria text,
  tecido_base text,
  grupo_tamanho text,
  preco_venda numeric(12,2),
  preco_custo numeric(12,2),
  ativo boolean not null default true
);
comment on column grapple.produtos.grupo_tamanho is 'Grupo de tamanhos sugerido na grade do orçamento (ex.: Kimono adulto).';

create table grapple.vendedores (nome text primary key);
create table grapple.formas_pagamento (nome text primary key);

-- ---------- Orçamentos ----------
create table grapple.orcamentos (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique,
  tipo grapple.orcamento_tipo not null default 'CLIENTE',
  cliente_id uuid references grapple.clientes(id) on delete set null,
  cliente_nome text not null,
  data date not null default current_date,
  vendedor text,
  forma_pagamento text,
  parcelas integer,
  prazo_dias_uteis integer,
  previsao_entrega date,
  validade_dias integer not null default 15,
  desconto numeric(12,2) not null default 0,
  observacoes text,
  observacoes_internas text,
  status grapple.orcamento_status not null default 'ELABORACAO',
  revisao integer not null default 1,
  pdf_revisao integer,
  enviado_em timestamptz,
  aprovado_em timestamptz,
  recusado_em timestamptz,
  motivo_recusa text,
  pedido_id uuid,
  criado_em timestamptz not null default now(),
  criado_por text,
  atualizado_em timestamptz not null default now()
);
comment on table grapple.orcamentos is 'CLIENTE = uniforme personalizado para uma empresa. ESTOQUE = produção para a loja própria. Fluxo: Em elaboração → Enviado → Aprovado → Pedido (ou Recusado).';
create index on grapple.orcamentos (status);
create index on grapple.orcamentos (cliente_id);

create table grapple.orcamento_itens (
  id uuid primary key default gen_random_uuid(),
  orcamento_id uuid not null references grapple.orcamentos(id) on delete cascade,
  ordem integer not null default 1,
  tipo grapple.item_tipo not null default 'PRODUTO',
  produto_id uuid references grapple.produtos(id) on delete set null,
  referencia text,
  descricao text not null,
  tecido text,
  cor text,
  quantidade integer not null check (quantidade > 0),
  valor_unitario numeric(12,2) not null default 0,
  observacao text
);
comment on column grapple.orcamento_itens.quantidade is 'Total de peças do item (soma da grade quando houver grade).';
create index on grapple.orcamento_itens (orcamento_id);
create index on grapple.orcamento_itens (produto_id);

create table grapple.orcamento_item_grade (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references grapple.orcamento_itens(id) on delete cascade,
  ordem integer not null default 1,
  tamanho text not null,
  quantidade integer not null check (quantidade > 0),
  valor_unitario numeric(12,2)
);
comment on column grapple.orcamento_item_grade.valor_unitario is 'Preço deste tamanho; vazio = usa o valor unitário do item.';
create index on grapple.orcamento_item_grade (item_id);

create table grapple.orcamento_item_personalizacoes (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references grapple.orcamento_itens(id) on delete cascade,
  ordem integer not null default 1,
  tipo grapple.personalizacao_tipo not null,
  posicao text,
  descricao text,
  valor_adicional numeric(12,2) not null default 0
);
comment on column grapple.orcamento_item_personalizacoes.valor_adicional is 'Acréscimo por peça (somado ao preço de cada peça do item).';
create index on grapple.orcamento_item_personalizacoes (item_id);

-- ---------- Pedidos ----------
create table grapple.pedidos (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique,
  tipo grapple.orcamento_tipo not null,
  orcamento_id uuid references grapple.orcamentos(id),
  cliente_id uuid references grapple.clientes(id) on delete set null,
  cliente_nome text not null,
  data date not null default current_date,
  previsao_entrega date,
  vendedor text,
  forma_pagamento text,
  parcelas integer,
  frete numeric(12,2) not null default 0,
  desconto numeric(12,2) not null default 0,
  observacoes text,
  status grapple.pedido_status not null default 'ABERTO',
  cancelado_em timestamptz,
  motivo_cancelamento text,
  criado_em timestamptz not null default now(),
  criado_por text
);
comment on table grapple.pedidos is 'Pedido aprovado. Cada linha de pedido_itens (produto × cor × tamanho) é o saldo que as ordens de produção vão consumir.';
create index on grapple.pedidos (orcamento_id);
create index on grapple.pedidos (cliente_id);
alter table grapple.orcamentos add constraint orcamentos_pedido_fk foreign key (pedido_id) references grapple.pedidos(id) on delete set null;
create index on grapple.orcamentos (pedido_id);

create table grapple.pedido_itens (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references grapple.pedidos(id) on delete cascade,
  orcamento_item_id uuid,
  ordem integer not null default 1,
  tipo grapple.item_tipo not null default 'PRODUTO',
  produto_id uuid references grapple.produtos(id) on delete set null,
  referencia text,
  descricao text not null,
  tecido text,
  cor text,
  tamanho text,
  quantidade integer not null check (quantidade > 0),
  valor_unitario numeric(12,2) not null default 0,
  valor_adicional numeric(12,2) not null default 0,
  personalizacoes jsonb not null default '[]',
  observacao text
);
comment on column grapple.pedido_itens.personalizacoes is 'Cópia das personalizações do item do orçamento: [{tipo, posicao, descricao, valor_adicional}].';
create index on grapple.pedido_itens (pedido_id);
create index on grapple.pedido_itens (produto_id);

-- ---------- Dados iniciais ----------
insert into grapple.tamanhos(codigo, grupo, ordem) values
  ('M000','Kimono infantil',1),('M00','Kimono infantil',2),('M0','Kimono infantil',3),('M1','Kimono infantil',4),
  ('M2','Kimono infantil',5),('M3','Kimono infantil',6),('M4','Kimono infantil',7),
  ('F1','Kimono feminino',11),('F2','Kimono feminino',12),('F3','Kimono feminino',13),('F4','Kimono feminino',14),
  ('A0','Kimono adulto',21),('A1','Kimono adulto',22),('A2','Kimono adulto',23),('A3','Kimono adulto',24),
  ('A4','Kimono adulto',25),('A5','Kimono adulto',26),('A6','Kimono adulto',27),
  ('PP','Vestuário',31),('P','Vestuário',32),('M','Vestuário',33),('G','Vestuário',34),('GG','Vestuário',35),
  ('XG','Vestuário',36),('XGG','Vestuário',37),('ÚNICO','Vestuário',40);
insert into grapple.formas_pagamento(nome) values ('PIX'),('Boleto'),('Cartão de crédito'),('Transferência'),('Dinheiro');
