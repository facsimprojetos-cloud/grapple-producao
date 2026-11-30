-- GRAPPLE SPORT — funções, regras de negócio, views e segurança (RLS)

-- ---------- Utilidades ----------
create or replace function grapple.hoje() returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'America/Sao_Paulo')::date
$$;
create or replace function grapple.eh_usuario() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from grapple.usuarios u where u.id = auth.uid() and u.ativo)
$$;
create or replace function grapple.tem_perfil(p text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from grapple.usuarios u where u.id = auth.uid() and u.ativo and ('admin' = any(u.perfis) or p = any(u.perfis)))
$$;
create or replace function grapple.exigir_perfil(p text) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not grapple.tem_perfil(p) then
    raise exception 'Acesso negado: esta ação exige o perfil "%".', p using errcode = '42501';
  end if;
end $$;
create or replace function grapple.usuario() returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select u.nome from grapple.usuarios u where u.id = auth.uid()), auth.jwt()->>'email', current_user)
$$;
create or replace function grapple.proximo_numero(prefixo text) returns text language plpgsql security definer set search_path = '' as $$
declare ano text := to_char(now() at time zone 'America/Sao_Paulo', 'YYYY'); v int;
begin
  insert into grapple.contadores(chave, valor) values (prefixo || '-' || ano, 1)
  on conflict (chave) do update set valor = grapple.contadores.valor + 1 returning valor into v;
  return prefixo || '-' || ano || '-' || lpad(v::text, 4, '0');
end $$;
create or replace function grapple.trg_auditoria() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into grapple.auditoria(usuario, tabela, operacao, registro_id, dados)
  values (grapple.usuario(), tg_table_name, tg_op, coalesce(new.id, old.id),
          case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end);
  return null;
end $$;
create trigger auditoria after insert or update or delete on grapple.pedidos for each row execute function grapple.trg_auditoria();
create trigger auditoria after insert or update or delete on grapple.lotes for each row execute function grapple.trg_auditoria();
create trigger auditoria after insert or update or delete on grapple.clientes for each row execute function grapple.trg_auditoria();

-- ---------- SKU → modelo ----------
-- KPP-M0 → (KPP-M*, M0) · KPA-A1-RIPSTOP → (KPA-A*-RIPSTOP, A1) · TRA-KPP-B2 → (TRA-KPP-M*, B2) · FAZN-M → (FAZN-M*, M)
create or replace function grapple.decompor_sku(p_sku text, out chave text, out tamanho text) language plpgsql stable set search_path = '' as $$
declare t text[] := string_to_array(upper(trim(p_sku)), '-'); i int; fam text;
begin
  chave := upper(trim(p_sku)); tamanho := null;
  if t is null then return; end if;
  for i in 2 .. coalesce(array_length(t, 1), 0) loop
    if t[i] ~ '^(A[0-9]|M0{0,3}|M[1-9]|B[0-9]|F[0-9]|PP|P|G|GG|XG|XGG|EG|EGG|UN|U)$' then
      tamanho := t[i];
      fam := coalesce((select x.familia from grapple.tamanhos x where x.codigo = t[i]),
                      case left(t[i], 1) when 'A' then 'A' when 'M' then 'M' when 'B' then 'M' when 'F' then 'F' else '*' end);
      t[i] := case when fam = '*' then '*' else fam || '*' end;
      chave := array_to_string(t, '-');
      return;
    end if;
  end loop;
end $$;

-- Garante que o SKU exista no catálogo (SKU novo vindo do Tiny cria o modelo com o nome da descrição)
create or replace function grapple._garantir_sku(p_sku text, p_descricao text) returns text language plpgsql security definer set search_path = '' as $$
declare v_sku text := upper(trim(p_sku)); d record; v_nome text;
begin
  if coalesce(v_sku, '') = '' then raise exception 'Item sem SKU.'; end if;
  if exists (select 1 from grapple.skus where sku = v_sku) then
    update grapple.skus set descricao = coalesce(descricao, nullif(trim(p_descricao), '')) where sku = v_sku;
    return v_sku;
  end if;
  select * into d from grapple.decompor_sku(v_sku);
  v_nome := coalesce(nullif(trim(split_part(coalesce(p_descricao, ''), ' - ', 1)), ''), d.chave);
  insert into grapple.modelos(chave, nome) values (d.chave, left(v_nome, 120)) on conflict (chave) do nothing;
  insert into grapple.skus(sku, modelo_chave, tamanho, descricao) values (v_sku, d.chave, d.tamanho, nullif(trim(p_descricao), ''));
  return v_sku;
end $$;

-- ---------- Usuários ----------
create or replace function grapple.status_sistema() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'tem_admin', exists (select 1 from grapple.usuarios),
    'usuario', (select jsonb_build_object('nome', u.nome, 'perfis', u.perfis, 'ativo', u.ativo) from grapple.usuarios u where u.id = auth.uid()))
$$;
create or replace function grapple.bootstrap_admin(p_nome text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Faça login primeiro.'; end if;
  perform pg_advisory_xact_lock(hashtext('grapple.bootstrap'));
  if exists (select 1 from grapple.usuarios) then raise exception 'Já existe administrador configurado.'; end if;
  insert into grapple.usuarios(id, nome, email, perfis)
  select auth.uid(), trim(p_nome), u.email, array['admin'] from auth.users u where u.id = auth.uid();
end $$;
create or replace function grapple._criar_conta_auth(p_email text, p_senha text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_email text := lower(trim(p_email));
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'E-mail inválido: %', p_email; end if;
  select id into v_id from auth.users where lower(email) = v_email;
  if v_id is not null then return v_id; end if;
  v_id := gen_random_uuid();
  insert into auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change, email_change_token_new)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_senha, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb, '{"sistema":"grapple"}'::jsonb, now(), now(), '', '', '', '');
  insert into auth.identities(id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id, v_id::text, jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true), 'email', now(), now(), now());
  return v_id;
end $$;
create or replace function grapple.criar_usuario(p_email text, p_nome text, p_perfis text[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_existia boolean; v_email text := lower(trim(p_email));
begin
  perform grapple.exigir_perfil('admin');
  if coalesce(trim(p_nome), '') = '' then raise exception 'Informe o nome.'; end if;
  if coalesce(array_length(p_perfis, 1), 0) = 0 then raise exception 'Marque ao menos um perfil.'; end if;
  if exists (select 1 from grapple.usuarios where lower(email) = v_email) then raise exception 'Este e-mail já é usuário do sistema.'; end if;
  v_existia := exists (select 1 from auth.users where lower(email) = v_email);
  v_id := grapple._criar_conta_auth(v_email, '123456');
  insert into grapple.usuarios(id, nome, email, perfis) values (v_id, trim(p_nome), v_email, p_perfis);
  return jsonb_build_object('id', v_id, 'conta_existente', v_existia);
end $$;
create or replace function grapple.liberar_conta(p_id uuid, p_nome text, p_perfis text[]) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform grapple.exigir_perfil('admin');
  if coalesce(array_length(p_perfis, 1), 0) = 0 then raise exception 'Marque ao menos um perfil.'; end if;
  insert into grapple.usuarios(id, nome, email, perfis)
  select u.id, coalesce(nullif(trim(p_nome), ''), u.email), u.email, p_perfis from auth.users u where u.id = p_id
  on conflict (id) do update set perfis = excluded.perfis, ativo = true;
end $$;
create or replace function grapple.redefinir_senha(p_usuario uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform grapple.exigir_perfil('admin');
  if not exists (select 1 from grapple.usuarios where id = p_usuario) then raise exception 'Usuário não encontrado.'; end if;
  update auth.users set encrypted_password = extensions.crypt('123456', extensions.gen_salt('bf')),
    email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now() where id = p_usuario;
end $$;
create or replace function grapple.contas_pendentes() returns table(id uuid, email text, criado_em timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform grapple.exigir_perfil('admin');
  return query select u.id, u.email::text, u.created_at from auth.users u
    where coalesce(u.raw_user_meta_data->>'sistema', '') = 'grapple'
      and not exists (select 1 from grapple.usuarios g where g.id = u.id)
    order by u.created_at desc;
end $$;

-- ---------- Pedidos ----------
-- Importa o pedido lido do PDF do Tiny (ou lançado à mão para estoque).
-- Mesmo número já importado: só substitui com p_substituir = true e se nenhuma peça dele estiver em lote.
create or replace function grapple.pedido_importar(p jsonb, p_substituir boolean default false) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_origem text := coalesce(nullif(trim(p->>'origem'), ''), 'TINY'); v_num text := nullif(trim(p->>'numero'), '');
        v_tipo grapple.pedido_tipo := coalesce(nullif(p->>'tipo', ''), 'CLIENTE')::grapple.pedido_tipo;
        c jsonb := coalesce(p->'cliente', '{}'); v_cli uuid; v_doc text; v_nome text; v_id uuid; it jsonb; ord int := 0; q numeric; v_sku text;
begin
  perform grapple.exigir_perfil('comercial');
  if jsonb_typeof(p->'itens') is distinct from 'array' or jsonb_array_length(p->'itens') = 0 then raise exception 'O pedido não tem itens.'; end if;
  if v_num is null then
    if v_origem = 'TINY' then raise exception 'Informe o número do pedido/proposta do Tiny.'; end if;
    v_num := grapple.proximo_numero(case when v_tipo = 'ESTOQUE' then 'EST' else 'MAN' end);
  end if;
  v_nome := nullif(trim(c->>'nome'), '');
  if v_tipo = 'CLIENTE' and v_nome is null then raise exception 'Informe o cliente.'; end if;

  select id into v_id from grapple.pedidos where origem = v_origem and numero = v_num for update;
  if v_id is not null then
    if not p_substituir then
      raise exception 'JA_IMPORTADO: O pedido % já foi importado em %.', v_num,
        (select to_char(criado_em at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') from grapple.pedidos where id = v_id);
    end if;
    if exists (select 1 from grapple.lote_itens li join grapple.lotes l on l.id = li.lote_id join grapple.pedido_itens pi on pi.id = li.pedido_item_id
                where pi.pedido_id = v_id and l.situacao <> 'CANCELADO') then
      raise exception 'O pedido % já tem peças em lote de produção e não pode ser substituído.', v_num;
    end if;
    delete from grapple.pedido_itens where pedido_id = v_id;
  end if;

  -- cliente: acha pelo CNPJ/CPF, senão pelo nome; senão cadastra
  if v_tipo = 'CLIENTE' then
    v_doc := nullif(regexp_replace(coalesce(c->>'documento', ''), '\D', '', 'g'), '');
    if v_doc is not null then select id into v_cli from grapple.clientes where regexp_replace(documento, '\D', '', 'g') = v_doc; end if;
    if v_cli is null then select id into v_cli from grapple.clientes where lower(nome) = lower(v_nome) and documento is null limit 1; end if;
    if v_cli is null then
      insert into grapple.clientes(nome, documento, endereco, cidade, uf, cep, telefone, email)
      values (v_nome, nullif(trim(c->>'documento'), ''), nullif(trim(c->>'endereco'), ''), nullif(trim(c->>'cidade'), ''), nullif(trim(c->>'uf'), ''),
              nullif(trim(c->>'cep'), ''), nullif(trim(c->>'telefone'), ''), nullif(trim(c->>'email'), ''))
      returning id into v_cli;
    else
      update grapple.clientes set documento = coalesce(documento, nullif(trim(c->>'documento'), '')),
        endereco = coalesce(nullif(trim(c->>'endereco'), ''), endereco), cidade = coalesce(nullif(trim(c->>'cidade'), ''), cidade),
        uf = coalesce(nullif(trim(c->>'uf'), ''), uf), cep = coalesce(nullif(trim(c->>'cep'), ''), cep),
        telefone = coalesce(nullif(trim(c->>'telefone'), ''), telefone), email = coalesce(nullif(trim(c->>'email'), ''), email)
      where id = v_cli;
    end if;
  end if;

  if v_id is null then
    insert into grapple.pedidos(origem, numero, tipo, cliente_nome, criado_por) values (v_origem, v_num, v_tipo, coalesce(v_nome, 'Estoque da loja'), grapple.usuario())
    returning id into v_id;
  end if;
  update grapple.pedidos set
    tipo = v_tipo, cliente_id = v_cli, cliente_nome = coalesce(v_nome, 'Estoque da loja'),
    data = coalesce(nullif(p->>'data', '')::date, grapple.hoje()),
    previsao_entrega = nullif(p->>'previsao_entrega', '')::date,
    validade_dias = nullif(p->>'validade_dias', '')::int,
    total_itens = nullif(p->>'total_itens', '')::numeric, frete = coalesce(nullif(p->>'frete', '')::numeric, 0),
    desconto = coalesce(nullif(p->>'desconto', '')::numeric, 0), total = nullif(p->>'total', '')::numeric,
    observacoes = nullif(trim(p->>'observacoes'), ''), arquivo_nome = nullif(p->>'arquivo_nome', ''),
    situacao = 'ATIVO', cancelado_em = null, motivo_cancelamento = null
  where id = v_id;

  for it in select * from jsonb_array_elements(p->'itens') loop
    ord := ord + 1;
    q := nullif(it->>'quantidade', '')::numeric;
    if q is null or q <= 0 then raise exception 'Item % (%): quantidade inválida.', ord, it->>'sku'; end if;
    if q <> trunc(q) then raise exception 'Item % (%): quantidade % não é inteira.', ord, it->>'sku', q; end if;
    v_sku := grapple._garantir_sku(it->>'sku', it->>'descricao');
    insert into grapple.pedido_itens(pedido_id, ordem, sku, descricao, quantidade, unidade, preco_unitario, total)
    values (v_id, ord, v_sku, nullif(trim(it->>'descricao'), ''), q::int, coalesce(nullif(it->>'unidade', ''), 'UN'),
            nullif(it->>'preco_unitario', '')::numeric, nullif(it->>'total', '')::numeric);
  end loop;
  return v_id;
end $$;

create or replace function grapple.pedido_atualizar(p_id uuid, p_previsao date, p_observacoes text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform grapple.exigir_perfil('comercial');
  update grapple.pedidos set previsao_entrega = p_previsao, observacoes = nullif(trim(p_observacoes), '') where id = p_id;
  if not found then raise exception 'Pedido não encontrado.'; end if;
end $$;

create or replace function grapple.pedido_entregar(p_id uuid, p_entregue boolean default true) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform grapple.exigir_perfil('comercial');
  update grapple.pedidos set situacao = case when p_entregue then 'ENTREGUE' else 'ATIVO' end::grapple.pedido_situacao,
         entregue_em = case when p_entregue then now() end
   where id = p_id and situacao <> 'CANCELADO';
  if not found then raise exception 'Pedido não encontrado ou cancelado.'; end if;
end $$;

-- Cancela o pedido. Peças dele que já estão em lote continuam no lote, mas passam a ser do estoque.
create or replace function grapple.pedido_cancelar(p_id uuid, p_motivo text) returns integer
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform grapple.exigir_perfil('comercial');
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Informe o motivo.'; end if;
  update grapple.pedidos set situacao = 'CANCELADO', cancelado_em = now(), motivo_cancelamento = trim(p_motivo) where id = p_id and situacao <> 'CANCELADO';
  if not found then raise exception 'Pedido não encontrado ou já cancelado.'; end if;
  update grapple.lote_itens li set pedido_item_id = null
    from grapple.pedido_itens pi, grapple.lotes l
   where pi.id = li.pedido_item_id and pi.pedido_id = p_id and l.id = li.lote_id and l.situacao <> 'CANCELADO';
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- Lotes ----------
-- p = {modelo_chave, alocacoes:[{pedido_item_id, quantidade}], extras:[{sku, quantidade}], previsao, observacao}
create or replace function grapple.lote_criar(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_mod text := nullif(trim(p->>'modelo_chave'), ''); v_lote uuid; a jsonb; q int; pi record; v_etapa text; v_tot int := 0; v_sku text;
begin
  perform grapple.exigir_perfil('pcp');
  if v_mod is null or not exists (select 1 from grapple.modelos where chave = v_mod) then raise exception 'Modelo inválido.'; end if;
  select codigo into v_etapa from grapple.etapas where ativo order by ordem limit 1;
  if v_etapa is null then raise exception 'Cadastre as etapas de produção primeiro.'; end if;
  insert into grapple.lotes(numero, modelo_chave, etapa_codigo, previsao, observacao, criado_por)
  values (grapple.proximo_numero('LOTE'), v_mod, v_etapa, nullif(p->>'previsao', '')::date, nullif(trim(p->>'observacao'), ''), grapple.usuario())
  returning id into v_lote;

  for a in select * from jsonb_array_elements(coalesce(p->'alocacoes', '[]')) loop
    q := coalesce(nullif(a->>'quantidade', '')::int, 0);
    if q <= 0 then continue; end if;
    select i.id, i.sku, i.quantidade, pd.numero, pd.situacao, s.modelo_chave into pi
      from grapple.pedido_itens i join grapple.pedidos pd on pd.id = i.pedido_id join grapple.skus s on s.sku = i.sku
     where i.id = (a->>'pedido_item_id')::uuid for update of i;
    if pi.id is null then raise exception 'Item de pedido não encontrado.'; end if;
    if pi.situacao <> 'ATIVO' then raise exception 'O pedido % não está ativo.', pi.numero; end if;
    if pi.modelo_chave <> v_mod then raise exception 'O SKU % não é do modelo %.', pi.sku, v_mod; end if;
    if q > pi.quantidade - coalesce((select sum(li.quantidade) from grapple.lote_itens li join grapple.lotes l on l.id = li.lote_id
                                      where li.pedido_item_id = pi.id and l.situacao <> 'CANCELADO'), 0) then
      raise exception 'Pedido % · %: quantidade maior que o saldo a produzir.', pi.numero, pi.sku; end if;
    insert into grapple.lote_itens(lote_id, sku, pedido_item_id, quantidade) values (v_lote, pi.sku, pi.id, q);
    v_tot := v_tot + q;
  end loop;

  for a in select * from jsonb_array_elements(coalesce(p->'extras', '[]')) loop
    q := coalesce(nullif(a->>'quantidade', '')::int, 0);
    if q <= 0 then continue; end if;
    v_sku := upper(trim(a->>'sku'));
    if not exists (select 1 from grapple.skus where sku = v_sku and modelo_chave = v_mod) then raise exception 'O SKU % não é do modelo %.', v_sku, v_mod; end if;
    insert into grapple.lote_itens(lote_id, sku, pedido_item_id, quantidade) values (v_lote, v_sku, null, q);
    v_tot := v_tot + q;
  end loop;

  if v_tot = 0 then raise exception 'O lote está vazio.'; end if;
  insert into grapple.lote_historico(lote_id, etapa_codigo, evento, usuario, observacao) values (v_lote, v_etapa, 'CRIADO', grapple.usuario(), v_tot || ' peças');
  return v_lote;
end $$;

create or replace function grapple.lote_mover(p_id uuid, p_etapa text, p_obs text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare l grapple.lotes;
begin
  perform grapple.exigir_perfil('producao');
  select * into l from grapple.lotes where id = p_id for update;
  if l.id is null then raise exception 'Lote não encontrado.'; end if;
  if l.situacao <> 'EM_PRODUCAO' then raise exception 'O lote % não está em produção.', l.numero; end if;
  if not exists (select 1 from grapple.etapas where codigo = p_etapa and ativo) then raise exception 'Etapa inválida.'; end if;
  if l.etapa_codigo = p_etapa then return; end if;
  update grapple.lotes set etapa_codigo = p_etapa where id = p_id;
  insert into grapple.lote_historico(lote_id, etapa_codigo, evento, usuario, observacao) values (p_id, p_etapa, 'ETAPA', grapple.usuario(), nullif(trim(p_obs), ''));
end $$;

create or replace function grapple.lote_concluir(p_id uuid, p_obs text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform grapple.exigir_perfil('producao');
  update grapple.lotes set situacao = 'CONCLUIDO', concluido_em = now() where id = p_id and situacao = 'EM_PRODUCAO';
  if not found then raise exception 'Lote não encontrado ou não está em produção.'; end if;
  insert into grapple.lote_historico(lote_id, evento, usuario, observacao) values (p_id, 'CONCLUIDO', grapple.usuario(), nullif(trim(p_obs), ''));
end $$;

create or replace function grapple.lote_reabrir(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform grapple.exigir_perfil('supervisor');
  update grapple.lotes set situacao = 'EM_PRODUCAO', concluido_em = null where id = p_id and situacao = 'CONCLUIDO';
  if not found then raise exception 'Só dá para reabrir lote concluído.'; end if;
  insert into grapple.lote_historico(lote_id, evento, usuario) values (p_id, 'REABERTO', grapple.usuario());
end $$;

-- Cancelar devolve as peças ao saldo dos pedidos (voltam para o agregador)
create or replace function grapple.lote_cancelar(p_id uuid, p_motivo text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform grapple.exigir_perfil('pcp');
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Informe o motivo.'; end if;
  update grapple.lotes set situacao = 'CANCELADO', cancelado_em = now(), motivo_cancelamento = trim(p_motivo) where id = p_id and situacao = 'EM_PRODUCAO';
  if not found then raise exception 'Só dá para cancelar lote em produção.'; end if;
  insert into grapple.lote_historico(lote_id, evento, usuario, observacao) values (p_id, 'CANCELADO', grapple.usuario(), trim(p_motivo));
end $$;

-- ---------- Views ----------
create or replace view grapple.v_pedido_itens with (security_invoker = true) as
select i.*, p.numero as pedido_numero, p.tipo as pedido_tipo, p.cliente_nome, p.situacao as pedido_situacao, p.data as pedido_data, p.previsao_entrega,
  s.modelo_chave, s.tamanho, coalesce(t.ordem, 99) as tamanho_ordem,
  coalesce(a.alocado, 0)::int as alocado, coalesce(a.produzido, 0)::int as produzido,
  (i.quantidade - coalesce(a.alocado, 0))::int as saldo
from grapple.pedido_itens i
join grapple.pedidos p on p.id = i.pedido_id
join grapple.skus s on s.sku = i.sku
left join grapple.tamanhos t on t.codigo = s.tamanho
left join (select li.pedido_item_id, sum(li.quantidade) alocado, sum(li.quantidade) filter (where l.situacao = 'CONCLUIDO') produzido
             from grapple.lote_itens li join grapple.lotes l on l.id = li.lote_id
            where l.situacao <> 'CANCELADO' and li.pedido_item_id is not null group by li.pedido_item_id) a on a.pedido_item_id = i.id;

create or replace view grapple.v_pedidos with (security_invoker = true) as
select p.*,
  coalesce(x.itens, 0)::int as itens, coalesce(x.pecas, 0)::int as pecas, coalesce(x.alocado, 0)::int as alocado,
  coalesce(x.produzido, 0)::int as produzido, coalesce(x.pecas - x.alocado, 0)::int as saldo,
  case when p.situacao <> 'ATIVO' then p.situacao::text
       when coalesce(x.produzido, 0) >= coalesce(x.pecas, 0) and x.pecas > 0 then 'PRONTO'
       when coalesce(x.alocado, 0) = 0 then 'AGUARDANDO'
       when x.alocado < x.pecas then 'PARCIAL'
       else 'EM_PRODUCAO' end as status_producao
from grapple.pedidos p
left join (select pedido_id, count(*) itens, sum(quantidade) pecas, sum(alocado) alocado, sum(produzido) produzido
             from grapple.v_pedido_itens group by pedido_id) x on x.pedido_id = p.id;

-- Agregador: o que falta produzir, somando todos os pedidos ativos, por modelo e tamanho
create or replace view grapple.v_agregador with (security_invoker = true) as
select i.modelo_chave, m.nome as modelo_nome, m.cor, m.categoria, i.sku, i.tamanho, i.tamanho_ordem,
  sum(i.saldo)::int as saldo, count(distinct i.pedido_id)::int as pedidos, min(i.previsao_entrega) as previsao_mais_cedo,
  min(i.pedido_data) as pedido_mais_antigo
from grapple.v_pedido_itens i join grapple.modelos m on m.chave = i.modelo_chave
where i.pedido_situacao = 'ATIVO' and i.saldo > 0
group by i.modelo_chave, m.nome, m.cor, m.categoria, i.sku, i.tamanho, i.tamanho_ordem;

create or replace view grapple.v_lotes with (security_invoker = true) as
select l.*, m.nome as modelo_nome, m.cor, m.categoria, e.nome as etapa_nome, e.ordem as etapa_ordem,
  coalesce(x.pecas, 0)::int as pecas, coalesce(x.pecas_estoque, 0)::int as pecas_estoque, coalesce(x.pedidos, 0)::int as pedidos, x.grade
from grapple.lotes l
join grapple.modelos m on m.chave = l.modelo_chave
join grapple.etapas e on e.codigo = l.etapa_codigo
left join (select li.lote_id, sum(li.quantidade) pecas, sum(li.quantidade) filter (where li.pedido_item_id is null) pecas_estoque,
                  count(distinct pi.pedido_id) pedidos,
                  (select string_agg(g.tamanho || ': ' || g.q, ' · ' order by g.o)
                     from (select s.tamanho, coalesce(t.ordem, 99) o, sum(li2.quantidade) q from grapple.lote_itens li2 join grapple.skus s on s.sku = li2.sku
                             left join grapple.tamanhos t on t.codigo = s.tamanho where li2.lote_id = li.lote_id group by 1, 2) g) grade
             from grapple.lote_itens li left join grapple.pedido_itens pi on pi.id = li.pedido_item_id group by li.lote_id) x on x.lote_id = l.id;

-- ---------- Segurança ----------
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'grapple' loop
    execute format('alter table grapple.%I enable row level security', t);
    execute format('revoke all on grapple.%I from anon, public', t);
    execute format('grant select on grapple.%I to authenticated', t);
  end loop;
end $$;
grant select on grapple.v_pedido_itens, grapple.v_pedidos, grapple.v_agregador, grapple.v_lotes to authenticated;
revoke all on grapple.v_pedido_itens, grapple.v_pedidos, grapple.v_agregador, grapple.v_lotes from anon;

do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'grapple' and tablename not in ('usuarios', 'auditoria', 'contadores') loop
    execute format('create policy leitura_usuarios on grapple.%I for select to authenticated using ((select grapple.eh_usuario()))', t);
  end loop;
end $$;
create policy usuario_ve_proprio on grapple.usuarios for select to authenticated using (id = (select auth.uid()) or (select grapple.tem_perfil('admin')));
create policy admin_altera on grapple.usuarios for update to authenticated using ((select grapple.tem_perfil('admin'))) with check ((select grapple.tem_perfil('admin')));
create policy admin_exclui on grapple.usuarios for delete to authenticated using ((select grapple.tem_perfil('admin')));
grant update, delete on grapple.usuarios to authenticated;
create policy leitura_supervisor on grapple.auditoria for select to authenticated using ((select grapple.tem_perfil('supervisor')));

-- escrita direta só nos cadastros; pedidos e lotes só mudam pelas funções acima
do $$ declare t text; begin
  foreach t in array array['clientes', 'modelos', 'skus', 'tamanhos', 'etapas'] loop
    execute format('grant insert, update, delete on grapple.%I to authenticated', t);
    execute format('create policy cadastros_insere on grapple.%I for insert to authenticated with check ((select grapple.tem_perfil(''cadastros'')))', t);
    execute format('create policy cadastros_altera on grapple.%I for update to authenticated using ((select grapple.tem_perfil(''cadastros''))) with check ((select grapple.tem_perfil(''cadastros'')))', t);
    execute format('create policy cadastros_exclui on grapple.%I for delete to authenticated using ((select grapple.tem_perfil(''cadastros'')))', t);
  end loop;
end $$;
create policy comercial_altera on grapple.clientes for update to authenticated using ((select grapple.tem_perfil('comercial'))) with check ((select grapple.tem_perfil('comercial')));

revoke execute on all functions in schema grapple from public, anon;
grant execute on all functions in schema grapple to authenticated;
revoke execute on function grapple._criar_conta_auth(text, text) from authenticated;
revoke execute on function grapple._garantir_sku(text, text) from authenticated;
revoke execute on function grapple.trg_auditoria() from authenticated;
