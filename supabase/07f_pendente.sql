-- Grapple: funções de salvar estrutura e salvar compra (pendentes)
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

revoke execute on function grapple.estrutura_salvar(text, jsonb), grapple.compra_salvar(jsonb) from public, anon;
grant execute on function grapple.estrutura_salvar(text, jsonb), grapple.compra_salvar(jsonb) to authenticated;
