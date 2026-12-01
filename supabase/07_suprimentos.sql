-- GRAPPLE SPORT — Suprimentos: unidades de medida, matérias-primas, estrutura de produto, compras, estoque e baixa no corte.
-- A unidade de medida é a da matéria-prima: estrutura, compra e baixa de estoque usam sempre a mesma unidade.

create type grapple.compra_situacao as enum ('ABERTA', 'RECEBIDA', 'CANCELADA');

create table grapple.unidades (
  codigo text primary key,
  nome text not null,
  decimais integer not null default 2 check (decimais between 0 and 4)
);
insert into grapple.unidades(codigo, nome, decimais) values
  ('M', 'Metro', 2), ('CM', 'Centímetro', 0), ('UN', 'Unidade', 0), ('PC', 'Peça', 0), ('PAR', 'Par', 0),
  ('KG', 'Quilo', 3), ('G', 'Grama', 0), ('L', 'Litro', 2), ('CX', 'Caixa', 0), ('CONE', 'Cone de linha', 0);

create table grapple.fornecedores (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  documento text, contato text, telefone text, email text, observacao text,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);

create table grapple.materias_primas (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique,
  nome text not null unique,
  categoria text,
  unidade text not null references grapple.unidades(codigo) on update cascade,
  largura_m numeric(5,2),
  estoque_minimo numeric(14,3) not null default 0,
  custo_medio numeric(14,4) not null default 0,
  fornecedor_id uuid references grapple.fornecedores(id) on delete set null,
  observacao text,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
comment on table grapple.materias_primas is 'Insumos (tecidos, aviamentos, embalagens…). A unidade é a mesma da estrutura, da compra e da baixa.';
comment on column grapple.materias_primas.largura_m is 'Largura do rolo (tecidos), em metros.';
create index on grapple.materias_primas (fornecedor_id);

create table grapple.estrutura (
  id uuid primary key default gen_random_uuid(),
  sku text not null references grapple.skus(sku) on update cascade on delete cascade,
  mp_id uuid not null references grapple.materias_primas(id),
  parte text,
  quantidade numeric(14,4) not null check (quantidade > 0),
  observacao text
);
comment on table grapple.estrutura is 'Estrutura do produto: quanto de cada matéria-prima uma peça do SKU consome, na unidade da matéria-prima.';
create unique index estrutura_unica on grapple.estrutura (sku, mp_id, coalesce(parte, ''));
create index on grapple.estrutura (mp_id);

create table grapple.compras (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique,
  fornecedor_id uuid references grapple.fornecedores(id) on delete set null,
  fornecedor_nome text,
  data date not null default current_date,
  previsao date,
  situacao grapple.compra_situacao not null default 'ABERTA',
  nota_fiscal text,
  recebida_em timestamptz,
  cancelada_em timestamptz,
  motivo_cancelamento text,
  observacao text,
  criado_em timestamptz not null default now(),
  criado_por text
);
create index on grapple.compras (fornecedor_id);

create table grapple.compra_itens (
  id uuid primary key default gen_random_uuid(),
  compra_id uuid not null references grapple.compras(id) on delete cascade,
  ordem integer not null default 1,
  mp_id uuid not null references grapple.materias_primas(id),
  quantidade numeric(14,3) not null check (quantidade > 0),
  valor_unitario numeric(14,4),
  quantidade_recebida numeric(14,3)
);
create index on grapple.compra_itens (compra_id);
create index on grapple.compra_itens (mp_id);

create table grapple.estoque_mov (
  id bigint generated always as identity primary key,
  mp_id uuid not null references grapple.materias_primas(id),
  em timestamptz not null default now(),
  tipo text not null check (tipo in ('COMPRA', 'CORTE', 'AJUSTE', 'ESTORNO')),
  quantidade numeric(14,3) not null,
  custo_unitario numeric(14,4),
  compra_id uuid references grapple.compras(id),
  lote_id uuid references grapple.lotes(id),
  usuario text,
  observacao text
);
comment on table grapple.estoque_mov is 'Movimentos de estoque de matéria-prima (positivo entra, negativo sai), sempre na unidade da matéria-prima.';
create index on grapple.estoque_mov (mp_id);
create index on grapple.estoque_mov (lote_id);
create index on grapple.estoque_mov (compra_id);

alter table grapple.lotes add column corte_confirmado_em timestamptz, add column corte_confirmado_por text;

-- ---------- Migração: consumo da planilha (rolo 1,60 m) vira matéria-prima + estrutura ----------
insert into grapple.materias_primas(codigo, nome, categoria, unidade, largura_m, observacao)
select 'TEC-' || lpad(row_number() over (order by tecido)::text, 3, '0'), tecido || ' (1,60 m)', 'Tecido', 'M', 1.60,
       'Criado a partir da planilha Consumo por SKU'
from (select distinct tecido from grapple.sku_consumo where largura = 1.60) t;

insert into grapple.estrutura(sku, mp_id, parte, quantidade, observacao)
select c.sku, m.id, case c.parte when 'BLUSA' then 'Blusa' else 'Calça' end, c.metros, c.observacao
from grapple.sku_consumo c join grapple.materias_primas m on m.nome = c.tecido || ' (1,60 m)'
where c.largura = 1.60;

-- a planilha continua guardada em sku_consumo (inclusive os valores para rolo 1,68 m), mas a fonte passa a ser a estrutura

-- ---------- Funções ----------
create or replace function grapple._dec(p_mp uuid) returns integer language sql stable set search_path = '' as $$
  select coalesce((select u.decimais from grapple.materias_primas m join grapple.unidades u on u.codigo = m.unidade where m.id = p_mp), 3)
$$;

create or replace function grapple.estrutura_salvar(p_modelo text, p_linhas jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
-- p_linhas = [{mp_id, parte, observacao, quantidades: {SKU: qtd}}]; substitui toda a estrutura dos SKUs do modelo
declare l jsonb; k text; v numeric; n int := 0;
begin
  perform grapple.exigir_perfil('cadastros');
  if not exists (select 1 from grapple.modelos where chave = p_modelo) then raise exception 'Modelo não encontrado.'; end if;
  delete from grapple.estrutura e using grapple.skus s where s.sku = e.sku and s.modelo_chave = p_modelo;
  for l in select * from jsonb_array_elements(coalesce(p_linhas, '[]')) loop
    if not exists (select 1 from grapple.materias_primas where id = (l->>'mp_id')::uuid) then raise exception 'Matéria-prima inválida.'; end if;
    for k, v in select key, nullif(replace(value #>> '{}', ',', '.'), '')::numeric from jsonb_each(coalesce(l->'quantidades', '{}')) loop
      if v is null or v = 0 then continue; end if;
      if v < 0 then raise exception 'Quantidade negativa na estrutura (%).', k; end if;
      if not exists (select 1 from grapple.skus where sku = k and modelo_chave = p_modelo) then raise exception 'O SKU % não é do modelo %.', k, p_modelo; end if;
      insert into grapple.estrutura(sku, mp_id, parte, quantidade, observacao)
      values (k, (l->>'mp_id')::uuid, nullif(trim(l->>'parte'), ''), v, nullif(trim(l->>'observacao'), ''))
      on conflict (sku, mp_id, coalesce(parte, '')) do update set quantidade = grapple.estrutura.quantidade + excluded.quantidade;
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;

create or replace function grapple.compra_salvar(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
-- p = {id?, fornecedor_id, fornecedor_nome, data, previsao, observacao, itens:[{mp_id, quantidade, valor_unitario}]}
declare v_id uuid := nullif(p->>'id', '')::uuid; c grapple.compras; it jsonb; o int := 0; v_forn uuid := nullif(p->>'fornecedor_id', '')::uuid;
begin
  perform grapple.exigir_perfil('compras');
  if jsonb_typeof(p->'itens') is distinct from 'array' or jsonb_array_length(p->'itens') = 0 then raise exception 'Inclua pelo menos um item.'; end if;
  if v_id is null then
    insert into grapple.compras(numero, criado_por) values (grapple.proximo_numero('COMP'), grapple.usuario()) returning * into c;
  else
    select * into c from grapple.compras where id = v_id for update;
    if c.id is null then raise exception 'Compra não encontrada.'; end if;
    if c.situacao <> 'ABERTA' then raise exception 'A compra % já foi recebida ou cancelada.', c.numero; end if;
    delete from grapple.compra_itens where compra_id = c.id;
  end if;
  update grapple.compras set fornecedor_id = v_forn,
    fornecedor_nome = coalesce((select nome from grapple.fornecedores where id = v_forn), nullif(trim(p->>'fornecedor_nome'), '')),
    data = coalesce(nullif(p->>'data', '')::date, grapple.hoje()), previsao = nullif(p->>'previsao', '')::date,
    observacao = nullif(trim(p->>'observacao'), '')
  where id = c.id;
  for it in select * from jsonb_array_elements(p->'itens') loop
    o := o + 1;
    if nullif(it->>'mp_id', '') is null then raise exception 'Item %: escolha a matéria-prima.', o; end if;
    if coalesce(nullif(replace(it->>'quantidade', ',', '.'), '')::numeric, 0) <= 0 then raise exception 'Item %: quantidade inválida.', o; end if;
    insert into grapple.compra_itens(compra_id, ordem, mp_id, quantidade, valor_unitario)
    values (c.id, o, (it->>'mp_id')::uuid, replace(it->>'quantidade', ',', '.')::numeric, nullif(replace(it->>'valor_unitario', ',', '.'), '')::numeric);
  end loop;
  return c.id;
end $$;

-- Recebe a compra: dá entrada no estoque e atualiza o custo médio
create or replace function grapple.compra_receber(p_id uuid, p_itens jsonb, p_nota_fiscal text default null) returns void
language plpgsql security definer set search_path = '' as $$
-- p_itens = [{item_id, quantidade_recebida, valor_unitario}]
declare c grapple.compras; it record; r jsonb; q numeric; vu numeric; saldo numeric;
begin
  perform grapple.exigir_perfil('compras');
  select * into c from grapple.compras where id = p_id for update;
  if c.id is null then raise exception 'Compra não encontrada.'; end if;
  if c.situacao <> 'ABERTA' then raise exception 'A compra % já foi recebida ou cancelada.', c.numero; end if;
  for it in select * from grapple.compra_itens where compra_id = p_id order by ordem loop
    select x into r from jsonb_array_elements(coalesce(p_itens, '[]')) x where x->>'item_id' = it.id::text;
    q := coalesce(nullif(replace(r->>'quantidade_recebida', ',', '.'), '')::numeric, it.quantidade);
    vu := coalesce(nullif(replace(r->>'valor_unitario', ',', '.'), '')::numeric, it.valor_unitario);
    if q < 0 then raise exception 'Quantidade recebida negativa.'; end if;
    update grapple.compra_itens set quantidade_recebida = q, valor_unitario = vu where id = it.id;
    if q = 0 then continue; end if;
    select coalesce(sum(quantidade), 0) into saldo from grapple.estoque_mov where mp_id = it.mp_id;
    if vu is not null then
      update grapple.materias_primas set custo_medio = case when saldo > 0 then round((saldo * custo_medio + q * vu) / (saldo + q), 4) else vu end
       where id = it.mp_id;
    end if;
    insert into grapple.estoque_mov(mp_id, tipo, quantidade, custo_unitario, compra_id, usuario, observacao)
    values (it.mp_id, 'COMPRA', q, vu, p_id, grapple.usuario(), 'Compra ' || c.numero || coalesce(' · NF ' || nullif(trim(p_nota_fiscal), ''), ''));
  end loop;
  update grapple.compras set situacao = 'RECEBIDA', recebida_em = now(), nota_fiscal = nullif(trim(p_nota_fiscal), '') where id = p_id;
end $$;

create or replace function grapple.compra_cancelar(p_id uuid, p_motivo text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform grapple.exigir_perfil('compras');
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Informe o motivo.'; end if;
  update grapple.compras set situacao = 'CANCELADA', cancelada_em = now(), motivo_cancelamento = trim(p_motivo) where id = p_id and situacao = 'ABERTA';
  if not found then raise exception 'Só dá para cancelar compra em aberto.'; end if;
end $$;

-- Inventário: informa o saldo contado e o sistema lança a diferença
create or replace function grapple.estoque_ajustar(p_mp uuid, p_saldo_contado numeric, p_obs text) returns numeric
language plpgsql security definer set search_path = '' as $$
declare saldo numeric; dif numeric;
begin
  perform grapple.exigir_perfil('compras');
  if p_saldo_contado is null or p_saldo_contado < 0 then raise exception 'Informe o saldo contado.'; end if;
  if coalesce(trim(p_obs), '') = '' then raise exception 'Informe o motivo do ajuste.'; end if;
  select coalesce(sum(quantidade), 0) into saldo from grapple.estoque_mov where mp_id = p_mp;
  dif := p_saldo_contado - saldo;
  if dif = 0 then return 0; end if;
  insert into grapple.estoque_mov(mp_id, tipo, quantidade, usuario, observacao) values (p_mp, 'AJUSTE', dif, grapple.usuario(), trim(p_obs));
  return dif;
end $$;

-- Lançamento do corte: baixa os insumos conferidos e libera o lote para a próxima etapa
create or replace function grapple.lote_confirmar_corte(p_id uuid, p_linhas jsonb, p_obs text default null) returns void
language plpgsql security definer set search_path = '' as $$
-- p_linhas = [{mp_id, quantidade}] (quantidade efetivamente consumida, na unidade da matéria-prima)
declare l grapple.lotes; x jsonb; q numeric; v_prox text; n int := 0;
begin
  perform grapple.exigir_perfil('producao');
  select * into l from grapple.lotes where id = p_id for update;
  if l.id is null then raise exception 'Lote não encontrado.'; end if;
  if l.situacao <> 'EM_PRODUCAO' then raise exception 'O lote % não está em produção.', l.numero; end if;
  if l.corte_confirmado_em is not null then raise exception 'O corte do lote % já foi lançado.', l.numero; end if;
  for x in select * from jsonb_array_elements(coalesce(p_linhas, '[]')) loop
    q := nullif(replace(x->>'quantidade', ',', '.'), '')::numeric;
    if q is null or q = 0 then continue; end if;
    if q < 0 then raise exception 'Quantidade negativa no consumo.'; end if;
    if not exists (select 1 from grapple.materias_primas where id = (x->>'mp_id')::uuid) then raise exception 'Matéria-prima inválida.'; end if;
    insert into grapple.estoque_mov(mp_id, tipo, quantidade, custo_unitario, lote_id, usuario, observacao)
    select m.id, 'CORTE', -q, m.custo_medio, p_id, grapple.usuario(), 'Corte do lote ' || l.numero
      from grapple.materias_primas m where m.id = (x->>'mp_id')::uuid;
    n := n + 1;
  end loop;
  update grapple.lotes set corte_confirmado_em = now(), corte_confirmado_por = grapple.usuario() where id = p_id;
  select e.codigo into v_prox from grapple.etapas e
   where e.ativo and e.ordem > (select ordem from grapple.etapas where codigo = l.etapa_codigo) order by e.ordem limit 1;
  insert into grapple.lote_historico(lote_id, etapa_codigo, evento, usuario, observacao)
  values (p_id, l.etapa_codigo, 'CORTE', grapple.usuario(), concat_ws(' · ', n || ' insumo(s) baixado(s)', nullif(trim(p_obs), '')));
  if v_prox is not null then
    update grapple.lotes set etapa_codigo = v_prox where id = p_id;
    insert into grapple.lote_historico(lote_id, etapa_codigo, evento, usuario) values (p_id, v_prox, 'ETAPA', grapple.usuario());
  end if;
end $$;

-- Mover/concluir passam a exigir o corte lançado para sair da primeira etapa
create or replace function grapple.lote_mover(p_id uuid, p_etapa text, p_obs text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare l grapple.lotes; o_atual int; o_dest int; o_min int;
begin
  perform grapple.exigir_perfil('producao');
  select * into l from grapple.lotes where id = p_id for update;
  if l.id is null then raise exception 'Lote não encontrado.'; end if;
  if l.situacao <> 'EM_PRODUCAO' then raise exception 'O lote % não está em produção.', l.numero; end if;
  select ordem into o_dest from grapple.etapas where codigo = p_etapa and ativo;
  if o_dest is null then raise exception 'Etapa inválida.'; end if;
  if l.etapa_codigo = p_etapa then return; end if;
  select min(ordem) into o_min from grapple.etapas where ativo;
  if l.corte_confirmado_em is null and o_dest > o_min then
    raise exception 'CORTE_PENDENTE: lance o corte do lote % (conferência e baixa dos insumos) antes de avançar.', l.numero;
  end if;
  update grapple.lotes set etapa_codigo = p_etapa where id = p_id;
  insert into grapple.lote_historico(lote_id, etapa_codigo, evento, usuario, observacao) values (p_id, p_etapa, 'ETAPA', grapple.usuario(), nullif(trim(p_obs), ''));
end $$;

create or replace function grapple.lote_concluir(p_id uuid, p_obs text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare l grapple.lotes;
begin
  perform grapple.exigir_perfil('producao');
  select * into l from grapple.lotes where id = p_id for update;
  if l.id is null or l.situacao <> 'EM_PRODUCAO' then raise exception 'Lote não encontrado ou não está em produção.'; end if;
  if l.corte_confirmado_em is null then raise exception 'CORTE_PENDENTE: lance o corte do lote % antes de concluir.', l.numero; end if;
  update grapple.lotes set situacao = 'CONCLUIDO', concluido_em = now() where id = p_id;
  insert into grapple.lote_historico(lote_id, evento, usuario, observacao) values (p_id, 'CONCLUIDO', grapple.usuario(), nullif(trim(p_obs), ''));
end $$;

-- ---------- Views ----------
create or replace view grapple.v_lote_insumos with (security_invoker = true) as
select li.lote_id, m.id as mp_id, m.codigo, m.nome, m.categoria, m.unidade, u.decimais,
  string_agg(distinct e.parte, ', ') as partes,
  round(sum(li.quantidade * e.quantidade), 3) as necessario,
  (select coalesce(sum(x.quantidade), 0) from grapple.estoque_mov x where x.mp_id = m.id) as estoque,
  (select coalesce(-sum(x.quantidade), 0) from grapple.estoque_mov x where x.mp_id = m.id and x.lote_id = li.lote_id and x.tipo = 'CORTE') as baixado
from grapple.lote_itens li
join grapple.estrutura e on e.sku = li.sku
join grapple.materias_primas m on m.id = e.mp_id
join grapple.unidades u on u.codigo = m.unidade
group by li.lote_id, m.id, m.codigo, m.nome, m.categoria, m.unidade, u.decimais;

create or replace view grapple.v_estoque with (security_invoker = true) as
with saldo as (select mp_id, sum(quantidade) q from grapple.estoque_mov group by mp_id),
compra as (select ci.mp_id, sum(ci.quantidade) q from grapple.compra_itens ci join grapple.compras c on c.id = ci.compra_id where c.situacao = 'ABERTA' group by ci.mp_id),
nec_ped as (select e.mp_id, sum(i.saldo * e.quantidade) q from grapple.v_pedido_itens i join grapple.estrutura e on e.sku = i.sku
             where i.pedido_situacao = 'ATIVO' and i.saldo > 0 group by e.mp_id),
nec_lote as (select e.mp_id, sum(li.quantidade * e.quantidade) q from grapple.lote_itens li join grapple.lotes l on l.id = li.lote_id
              join grapple.estrutura e on e.sku = li.sku where l.situacao = 'EM_PRODUCAO' and l.corte_confirmado_em is null group by e.mp_id)
select m.*, u.nome as unidade_nome, u.decimais, f.nome as fornecedor_nome,
  round(coalesce(s.q, 0), 3) as estoque, round(coalesce(c.q, 0), 3) as em_compra,
  round(coalesce(np.q, 0), 3) as necessidade_pedidos, round(coalesce(nl.q, 0), 3) as necessidade_lotes,
  round(greatest(0, coalesce(np.q, 0) + coalesce(nl.q, 0) + m.estoque_minimo - coalesce(s.q, 0) - coalesce(c.q, 0)), 3) as a_comprar,
  (select count(*) from grapple.estrutura e where e.mp_id = m.id)::int as usos
from grapple.materias_primas m
join grapple.unidades u on u.codigo = m.unidade
left join grapple.fornecedores f on f.id = m.fornecedor_id
left join saldo s on s.mp_id = m.id left join compra c on c.mp_id = m.id
left join nec_ped np on np.mp_id = m.id left join nec_lote nl on nl.mp_id = m.id;

-- v_lotes passa a trazer as colunas novas do lote (corte lançado), acrescentadas no fim
create or replace view grapple.v_lotes with (security_invoker = true) as
select l.id, l.numero, l.modelo_chave, l.etapa_codigo, l.situacao, l.previsao, l.observacao, l.criado_em, l.criado_por, l.concluido_em, l.cancelado_em, l.motivo_cancelamento,
  m.nome as modelo_nome, m.cor, m.categoria, e.nome as etapa_nome, e.ordem as etapa_ordem,
  coalesce(x.pecas, 0)::int as pecas, coalesce(x.pecas_estoque, 0)::int as pecas_estoque, coalesce(x.pedidos, 0)::int as pedidos, x.grade,
  l.corte_confirmado_em, l.corte_confirmado_por
from grapple.lotes l
join grapple.modelos m on m.chave = l.modelo_chave
join grapple.etapas e on e.codigo = l.etapa_codigo
left join (select li.lote_id, sum(li.quantidade) pecas, sum(li.quantidade) filter (where li.pedido_item_id is null) pecas_estoque,
                  count(distinct pi.pedido_id) pedidos,
                  (select string_agg(g.tamanho || ': ' || g.q, ' · ' order by g.o)
                     from (select s.tamanho, coalesce(t.ordem, 99) o, sum(li2.quantidade) q from grapple.lote_itens li2 join grapple.skus s on s.sku = li2.sku
                             left join grapple.tamanhos t on t.codigo = s.tamanho where li2.lote_id = li.lote_id group by 1, 2) g) grade
             from grapple.lote_itens li left join grapple.pedido_itens pi on pi.id = li.pedido_item_id group by li.lote_id) x on x.lote_id = l.id;

create or replace view grapple.v_compras with (security_invoker = true) as
select c.*, coalesce(x.itens, 0)::int as itens, round(coalesce(x.total, 0), 2) as total
from grapple.compras c
left join (select compra_id, count(*) itens, sum(coalesce(quantidade_recebida, quantidade) * coalesce(valor_unitario, 0)) total
             from grapple.compra_itens group by compra_id) x on x.compra_id = c.id;

create or replace view grapple.v_estrutura_modelo with (security_invoker = true) as
select m.chave as modelo_chave, m.nome, m.cor, m.categoria,
  (select count(*) from grapple.skus s where s.modelo_chave = m.chave)::int as skus,
  (select count(distinct s.sku) from grapple.skus s join grapple.estrutura e on e.sku = s.sku where s.modelo_chave = m.chave)::int as skus_com_estrutura,
  (select string_agg(distinct mp.nome, ', ') from grapple.skus s join grapple.estrutura e on e.sku = s.sku join grapple.materias_primas mp on mp.id = e.mp_id where s.modelo_chave = m.chave) as insumos
from grapple.modelos m;

-- ---------- Segurança ----------
do $$ declare t text; begin
  foreach t in array array['unidades', 'fornecedores', 'materias_primas', 'estrutura', 'compras', 'compra_itens', 'estoque_mov'] loop
    execute format('alter table grapple.%I enable row level security', t);
    execute format('revoke all on grapple.%I from anon, public', t);
    execute format('grant select on grapple.%I to authenticated', t);
    execute format('create policy leitura_usuarios on grapple.%I for select to authenticated using ((select grapple.eh_usuario()))', t);
  end loop;
  -- escrita direta: cadastros (unidades, matérias-primas) e compras (fornecedores, matérias-primas). Estrutura, compras e estoque só pelas funções.
  foreach t in array array['unidades', 'materias_primas', 'fornecedores'] loop
    execute format('grant insert, update, delete on grapple.%I to authenticated', t);
    execute format('create policy cadastros_insere on grapple.%I for insert to authenticated with check ((select grapple.tem_perfil(''cadastros'')) or (select grapple.tem_perfil(''compras'')))', t);
    execute format('create policy cadastros_altera on grapple.%I for update to authenticated using ((select grapple.tem_perfil(''cadastros'')) or (select grapple.tem_perfil(''compras''))) with check ((select grapple.tem_perfil(''cadastros'')) or (select grapple.tem_perfil(''compras'')))', t);
    execute format('create policy cadastros_exclui on grapple.%I for delete to authenticated using ((select grapple.tem_perfil(''cadastros'')) or (select grapple.tem_perfil(''compras'')))', t);
  end loop;
end $$;
revoke all on grapple.v_lote_insumos, grapple.v_estoque, grapple.v_compras, grapple.v_estrutura_modelo, grapple.v_lotes from anon, public;
grant select on grapple.v_lote_insumos, grapple.v_estoque, grapple.v_compras, grapple.v_estrutura_modelo, grapple.v_lotes to authenticated;
create trigger auditoria after insert or update or delete on grapple.compras for each row execute function grapple.trg_auditoria();
create trigger auditoria after insert or update or delete on grapple.materias_primas for each row execute function grapple.trg_auditoria();

revoke execute on all functions in schema grapple from public, anon;
grant execute on all functions in schema grapple to authenticated;
revoke execute on function grapple._criar_conta_auth(text, text) from authenticated;
revoke execute on function grapple._garantir_sku(text, text) from authenticated;
revoke execute on function grapple.trg_auditoria() from authenticated;
