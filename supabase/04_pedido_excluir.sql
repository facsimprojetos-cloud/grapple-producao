-- Exclui um pedido (ex.: importado por engano). Bloqueia se alguma peça dele estiver em lote em produção ou concluído.
create or replace function grapple.pedido_excluir(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_num text; v_lotes text;
begin
  perform grapple.exigir_perfil('comercial');
  select numero into v_num from grapple.pedidos where id = p_id for update;
  if v_num is null then raise exception 'Pedido não encontrado.'; end if;
  select string_agg(distinct l.numero, ', ') into v_lotes
    from grapple.lote_itens li join grapple.lotes l on l.id = li.lote_id join grapple.pedido_itens pi on pi.id = li.pedido_item_id
   where pi.pedido_id = p_id and l.situacao <> 'CANCELADO';
  if v_lotes is not null then
    raise exception 'O pedido % tem peças no(s) lote(s) %. Cancele o lote ou o pedido em vez de excluir.', v_num, v_lotes;
  end if;
  -- lotes cancelados só guardam histórico: desvincula as linhas deste pedido
  update grapple.lote_itens li set pedido_item_id = null from grapple.pedido_itens pi where pi.id = li.pedido_item_id and pi.pedido_id = p_id;
  delete from grapple.pedidos where id = p_id;
end $$;
revoke execute on function grapple.pedido_excluir(uuid) from public, anon;
grant execute on function grapple.pedido_excluir(uuid) to authenticated;
