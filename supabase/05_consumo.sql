-- Consumo de tecido por SKU (planilha "Consumo por SKU"): tecido e metros lineares da blusa e da calça, por largura de rolo.
create table grapple.sku_consumo (
  id uuid primary key default gen_random_uuid(),
  sku text not null references grapple.skus(sku) on update cascade on delete cascade,
  parte text not null check (parte in ('BLUSA', 'CALCA')),
  tecido text not null,
  largura numeric(4,2) not null,
  metros numeric(8,3) not null check (metros > 0),
  observacao text,
  unique (sku, parte, largura)
);
comment on table grapple.sku_consumo is 'Metros lineares de tecido por peça. largura = largura do rolo em metros (1,60 ou 1,68).';
create index on grapple.sku_consumo (sku);

-- Resumo por modelo (para consulta em Cadastros)
create or replace view grapple.v_consumo_modelo with (security_invoker = true) as
select s.modelo_chave, m.nome as modelo_nome, m.cor, c.parte, c.tecido, c.largura,
  min(c.metros) as metros_min, max(c.metros) as metros_max, count(*)::int as skus
from grapple.sku_consumo c join grapple.skus s on s.sku = c.sku join grapple.modelos m on m.chave = s.modelo_chave
group by s.modelo_chave, m.nome, m.cor, c.parte, c.tecido, c.largura;

-- Tecido necessário por lote (quantidade × consumo de cada SKU)
create or replace view grapple.v_lote_tecido with (security_invoker = true) as
select li.lote_id, c.parte, c.tecido, c.largura, sum(li.quantidade)::int as pecas, round(sum(li.quantidade * c.metros), 2) as metros
from grapple.lote_itens li join grapple.sku_consumo c on c.sku = li.sku
group by li.lote_id, c.parte, c.tecido, c.largura;

alter table grapple.sku_consumo enable row level security;
revoke all on grapple.sku_consumo, grapple.v_consumo_modelo, grapple.v_lote_tecido from anon, public;
grant select on grapple.sku_consumo, grapple.v_consumo_modelo, grapple.v_lote_tecido to authenticated;
grant insert, update, delete on grapple.sku_consumo to authenticated;
create policy leitura_usuarios on grapple.sku_consumo for select to authenticated using ((select grapple.eh_usuario()));
create policy cadastros_insere on grapple.sku_consumo for insert to authenticated with check ((select grapple.tem_perfil('cadastros')));
create policy cadastros_altera on grapple.sku_consumo for update to authenticated using ((select grapple.tem_perfil('cadastros'))) with check ((select grapple.tem_perfil('cadastros')));
create policy cadastros_exclui on grapple.sku_consumo for delete to authenticated using ((select grapple.tem_perfil('cadastros')));
