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

create or replace function grapple.ordem_tamanho(t text) returns integer language sql stable set search_path = '' as $$
  select coalesce((select ordem from grapple.tamanhos where upper(codigo) = upper(trim(t))), 99)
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

create trigger auditoria after insert or update or delete on grapple.orcamentos for each row execute function grapple.trg_auditoria();
create trigger auditoria after insert or update or delete on grapple.pedidos for each row execute function grapple.trg_auditoria();
create trigger auditoria after insert or update or delete on grapple.clientes for each row execute function grapple.trg_auditoria();
create trigger auditoria after insert or update or delete on grapple.produtos for each row execute function grapple.trg_auditoria();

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
  -- Só contas criadas pela tela de login da Grapple (marcadas com sistema = grapple).
  return query select u.id, u.email::text, u.created_at from auth.users u
    where coalesce(u.raw_user_meta_data->>'sistema', '') = 'grapple'
      and not exists (select 1 from grapple.usuarios g where g.id = u.id)
    order by u.created_at desc;
end $$;

-- ---------- Orçamentos ----------
-- Salva o orçamento inteiro (cabeçalho + itens + grade + personalizações). Cada salvamento de um orçamento existente
-- gera uma nova revisão e volta o status para "Em elaboração" (o PDF enviado deixa de valer).
create or replace function grapple.orcamento_salvar(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; o grapple.orcamentos; it jsonb; g jsonb; x jsonb;
        v_item uuid; v_qtd int; ordem_i int := 0; ordem_g int; v_tipo grapple.item_tipo; v_otipo grapple.orcamento_tipo;
begin
  perform grapple.exigir_perfil('comercial');
  v_otipo := coalesce(nullif(p->>'tipo', ''), 'CLIENTE')::grapple.orcamento_tipo;
  if v_otipo = 'CLIENTE' and coalesce(trim(p->>'cliente_nome'), '') = '' then raise exception 'Informe o cliente.'; end if;
  if jsonb_typeof(p->'itens') is distinct from 'array' or jsonb_array_length(p->'itens') = 0 then raise exception 'Inclua pelo menos um item.'; end if;

  if v_id is null then
    insert into grapple.orcamentos(numero, tipo, cliente_nome, criado_por)
    values (grapple.proximo_numero(case when v_otipo = 'ESTOQUE' then 'EST' else 'ORC' end), v_otipo, 'x', grapple.usuario())
    returning * into o;
  else
    select * into o from grapple.orcamentos where id = v_id for update;
    if o.id is null then raise exception 'Orçamento não encontrado.'; end if;
    if o.status in ('PEDIDO', 'CANCELADO') then raise exception 'O orçamento % já virou pedido ou foi cancelado e não pode ser alterado.', o.numero; end if;
    update grapple.orcamentos set revisao = revisao + 1, status = 'ELABORACAO', enviado_em = null, aprovado_em = null,
           recusado_em = null, motivo_recusa = null where id = o.id;
  end if;

  update grapple.orcamentos set
    tipo = v_otipo,
    cliente_id = case when v_otipo = 'CLIENTE' then nullif(p->>'cliente_id', '')::uuid end,
    cliente_nome = case when v_otipo = 'ESTOQUE' then coalesce(nullif(trim(p->>'cliente_nome'), ''), 'Estoque da loja') else trim(p->>'cliente_nome') end,
    data = coalesce(nullif(p->>'data', '')::date, grapple.hoje()),
    vendedor = nullif(trim(p->>'vendedor'), ''),
    forma_pagamento = nullif(trim(p->>'forma_pagamento'), ''),
    parcelas = nullif(p->>'parcelas', '')::int,
    prazo_dias_uteis = nullif(p->>'prazo_dias_uteis', '')::int,
    previsao_entrega = nullif(p->>'previsao_entrega', '')::date,
    validade_dias = coalesce(nullif(p->>'validade_dias', '')::int, 15),
    desconto = coalesce(nullif(replace(p->>'desconto', ',', '.'), '')::numeric, 0),
    observacoes = nullif(p->>'observacoes', ''),
    observacoes_internas = nullif(p->>'observacoes_internas', ''),
    atualizado_em = now()
  where id = o.id;

  delete from grapple.orcamento_itens where orcamento_id = o.id;
  for it in select * from jsonb_array_elements(p->'itens') loop
    ordem_i := ordem_i + 1;
    if coalesce(trim(it->>'descricao'), '') = '' then raise exception 'Item %: informe a descrição.', ordem_i; end if;
    v_tipo := coalesce(nullif(it->>'tipo', ''), 'PRODUTO')::grapple.item_tipo;
    v_qtd := nullif(it->>'quantidade', '')::int;
    if v_tipo = 'PRODUTO' and jsonb_array_length(coalesce(it->'grade', '[]')) > 0 then
      select sum(nullif(y->>'quantidade', '')::int) into v_qtd from jsonb_array_elements(it->'grade') y where coalesce(nullif(y->>'quantidade', '')::int, 0) > 0;
    end if;
    if v_qtd is null or v_qtd < 1 then raise exception 'Item % (%): informe a quantidade ou a grade de tamanhos.', ordem_i, trim(it->>'descricao'); end if;

    insert into grapple.orcamento_itens(orcamento_id, ordem, tipo, produto_id, referencia, descricao, tecido, cor, quantidade, valor_unitario, observacao)
    values (o.id, ordem_i, v_tipo, case when v_tipo = 'PRODUTO' then nullif(it->>'produto_id', '')::uuid end,
            nullif(trim(it->>'referencia'), ''), trim(it->>'descricao'), nullif(trim(it->>'tecido'), ''), nullif(trim(it->>'cor'), ''),
            v_qtd, coalesce(nullif(replace(it->>'valor_unitario', ',', '.'), '')::numeric, 0), nullif(it->>'observacao', ''))
    returning id into v_item;

    if v_tipo = 'PRODUTO' then
      ordem_g := 0;
      for g in select * from jsonb_array_elements(coalesce(it->'grade', '[]')) loop
        if coalesce(nullif(g->>'quantidade', '')::int, 0) <= 0 then continue; end if;
        if coalesce(trim(g->>'tamanho'), '') = '' then raise exception 'Item %: tamanho em branco na grade.', ordem_i; end if;
        ordem_g := ordem_g + 1;
        insert into grapple.orcamento_item_grade(item_id, ordem, tamanho, quantidade, valor_unitario)
        values (v_item, ordem_g, upper(trim(g->>'tamanho')), (g->>'quantidade')::int, nullif(replace(g->>'valor_unitario', ',', '.'), '')::numeric);
      end loop;
      ordem_g := 0;
      for x in select * from jsonb_array_elements(coalesce(it->'personalizacoes', '[]')) loop
        ordem_g := ordem_g + 1;
        insert into grapple.orcamento_item_personalizacoes(item_id, ordem, tipo, posicao, descricao, valor_adicional)
        values (v_item, ordem_g, coalesce(nullif(x->>'tipo', ''), 'OUTRO')::grapple.personalizacao_tipo, nullif(trim(x->>'posicao'), ''),
                nullif(trim(x->>'descricao'), ''), coalesce(nullif(replace(x->>'valor_adicional', ',', '.'), '')::numeric, 0));
      end loop;
    end if;
  end loop;
  return o.id;
end $$;

create or replace function grapple.orcamento_pdf_gerado(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform grapple.exigir_perfil('comercial');
  update grapple.orcamentos set pdf_revisao = revisao where id = p_id;
end $$;

-- Move no quadro. Para orçamentos de CLIENTE, "Enviado" e "Aprovado" exigem o PDF da revisão atual.
create or replace function grapple.orcamento_mover(p_id uuid, p_status grapple.orcamento_status, p_motivo text default null)
returns grapple.orcamentos language plpgsql security definer set search_path = '' as $$
declare o grapple.orcamentos;
begin
  perform grapple.exigir_perfil('comercial');
  select * into o from grapple.orcamentos where id = p_id for update;
  if o.id is null then raise exception 'Orçamento não encontrado.'; end if;
  if o.status = 'PEDIDO' then raise exception 'Este orçamento já virou pedido e não pode voltar.'; end if;
  if p_status = 'PEDIDO' then raise exception 'Use "Virar pedido" para transformar o orçamento em pedido.'; end if;
  if o.tipo = 'CLIENTE' and p_status in ('ENVIADO', 'APROVADO') and o.pdf_revisao is distinct from o.revisao then
    raise exception 'Gere o PDF da revisão atual antes de marcar como enviado ou aprovado.'; end if;
  if p_status in ('RECUSADO', 'CANCELADO') and coalesce(trim(p_motivo), '') = '' then
    raise exception 'Informe o motivo.'; end if;
  update grapple.orcamentos set status = p_status,
         enviado_em = case when p_status = 'ENVIADO' then now() when p_status = 'ELABORACAO' then null else enviado_em end,
         aprovado_em = case when p_status = 'APROVADO' then now() else null end,
         recusado_em = case when p_status in ('RECUSADO', 'CANCELADO') then now() else null end,
         motivo_recusa = case when p_status in ('RECUSADO', 'CANCELADO') then trim(p_motivo) else null end,
         atualizado_em = now()
   where id = p_id returning * into o;
  return o;
end $$;

-- Cria um orçamento novo (em elaboração) copiando outro: útil para recompra ou para repetir uma produção de estoque.
create or replace function grapple.orcamento_duplicar(p_id uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare o grapple.orcamentos; n grapple.orcamentos; it grapple.orcamento_itens; v_item uuid;
begin
  perform grapple.exigir_perfil('comercial');
  select * into o from grapple.orcamentos where id = p_id;
  if o.id is null then raise exception 'Orçamento não encontrado.'; end if;
  insert into grapple.orcamentos(numero, tipo, cliente_id, cliente_nome, data, vendedor, forma_pagamento, parcelas, prazo_dias_uteis,
                                 validade_dias, desconto, observacoes, observacoes_internas, criado_por)
  values (grapple.proximo_numero(case when o.tipo = 'ESTOQUE' then 'EST' else 'ORC' end), o.tipo, o.cliente_id, o.cliente_nome, grapple.hoje(),
          o.vendedor, o.forma_pagamento, o.parcelas, o.prazo_dias_uteis, o.validade_dias, o.desconto, o.observacoes,
          concat_ws(E'\n', 'Cópia de ' || o.numero, o.observacoes_internas), grapple.usuario())
  returning * into n;
  for it in select * from grapple.orcamento_itens where orcamento_id = p_id order by ordem loop
    insert into grapple.orcamento_itens(orcamento_id, ordem, tipo, produto_id, referencia, descricao, tecido, cor, quantidade, valor_unitario, observacao)
    values (n.id, it.ordem, it.tipo, it.produto_id, it.referencia, it.descricao, it.tecido, it.cor, it.quantidade, it.valor_unitario, it.observacao)
    returning id into v_item;
    insert into grapple.orcamento_item_grade(item_id, ordem, tamanho, quantidade, valor_unitario)
    select v_item, ordem, tamanho, quantidade, valor_unitario from grapple.orcamento_item_grade where item_id = it.id;
    insert into grapple.orcamento_item_personalizacoes(item_id, ordem, tipo, posicao, descricao, valor_adicional)
    select v_item, ordem, tipo, posicao, descricao, valor_adicional from grapple.orcamento_item_personalizacoes where item_id = it.id;
  end loop;
  return n.id;
end $$;

-- Transforma o orçamento aprovado em pedido. Itens com grade viram uma linha por tamanho (saldo a produzir).
create or replace function grapple.orcamento_virar_pedido(p_id uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare o grapple.orcamentos; v_ped uuid; it grapple.orcamento_itens; g record; ordem_p int := 0; v_adic numeric; v_pers jsonb;
begin
  perform grapple.exigir_perfil('comercial');
  select * into o from grapple.orcamentos where id = p_id for update;
  if o.id is null then raise exception 'Orçamento não encontrado.'; end if;
  if o.status = 'PEDIDO' then return o.pedido_id; end if;
  if o.status <> 'APROVADO' then raise exception 'Registre a aprovação antes de virar pedido.'; end if;
  if not exists (select 1 from grapple.orcamento_itens where orcamento_id = p_id and tipo <> 'FRETE') then
    raise exception 'O pedido precisa de pelo menos um produto ou serviço.'; end if;

  insert into grapple.pedidos(numero, tipo, orcamento_id, cliente_id, cliente_nome, data, previsao_entrega, vendedor, forma_pagamento, parcelas,
                              frete, desconto, observacoes, criado_por)
  values (grapple.proximo_numero('PED'), o.tipo, o.id, o.cliente_id, o.cliente_nome, grapple.hoje(),
          coalesce(o.previsao_entrega, case when o.prazo_dias_uteis is not null then grapple.hoje() + (o.prazo_dias_uteis * 7 / 5) end),
          o.vendedor, o.forma_pagamento, o.parcelas,
          (select coalesce(sum(quantidade * valor_unitario), 0) from grapple.orcamento_itens where orcamento_id = p_id and tipo = 'FRETE'),
          o.desconto, o.observacoes, grapple.usuario())
  returning id into v_ped;

  for it in select * from grapple.orcamento_itens where orcamento_id = p_id and tipo <> 'FRETE' order by ordem loop
    select coalesce(sum(valor_adicional), 0),
           coalesce(jsonb_agg(jsonb_build_object('tipo', tipo, 'posicao', posicao, 'descricao', descricao, 'valor_adicional', valor_adicional) order by ordem), '[]')
      into v_adic, v_pers from grapple.orcamento_item_personalizacoes where item_id = it.id;
    if exists (select 1 from grapple.orcamento_item_grade where item_id = it.id) then
      for g in select tamanho, sum(quantidade)::int q, max(valor_unitario) vu from grapple.orcamento_item_grade where item_id = it.id
                group by tamanho order by grapple.ordem_tamanho(tamanho), tamanho loop
        ordem_p := ordem_p + 1;
        insert into grapple.pedido_itens(pedido_id, orcamento_item_id, ordem, tipo, produto_id, referencia, descricao, tecido, cor, tamanho,
                                         quantidade, valor_unitario, valor_adicional, personalizacoes, observacao)
        values (v_ped, it.id, ordem_p, it.tipo, it.produto_id, it.referencia, it.descricao, it.tecido, it.cor, g.tamanho,
                g.q, coalesce(g.vu, it.valor_unitario), v_adic, v_pers, it.observacao);
      end loop;
    else
      ordem_p := ordem_p + 1;
      insert into grapple.pedido_itens(pedido_id, orcamento_item_id, ordem, tipo, produto_id, referencia, descricao, tecido, cor, tamanho,
                                       quantidade, valor_unitario, valor_adicional, personalizacoes, observacao)
      values (v_ped, it.id, ordem_p, it.tipo, it.produto_id, it.referencia, it.descricao, it.tecido, it.cor, null,
              it.quantidade, it.valor_unitario, v_adic, v_pers, it.observacao);
    end if;
  end loop;
  update grapple.orcamentos set status = 'PEDIDO', pedido_id = v_ped, atualizado_em = now() where id = p_id;
  return v_ped;
end $$;

create or replace function grapple.pedido_atualizar(p_id uuid, p_previsao date, p_observacoes text, p_status grapple.pedido_status)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform grapple.exigir_perfil('comercial');
  if p_status = 'CANCELADO' then raise exception 'Use "Cancelar pedido".'; end if;
  update grapple.pedidos set previsao_entrega = p_previsao, observacoes = nullif(trim(p_observacoes), ''), status = p_status
   where id = p_id and status <> 'CANCELADO';
  if not found then raise exception 'Pedido não encontrado ou cancelado.'; end if;
end $$;

-- Cancela o pedido e devolve o orçamento para "Aprovado" (pode ser ajustado e virar pedido de novo).
create or replace function grapple.pedido_cancelar(p_id uuid, p_motivo text) returns void language plpgsql security definer set search_path = '' as $$
declare p grapple.pedidos;
begin
  perform grapple.exigir_perfil('supervisor');
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Informe o motivo.'; end if;
  select * into p from grapple.pedidos where id = p_id for update;
  if p.id is null then raise exception 'Pedido não encontrado.'; end if;
  if p.status = 'CANCELADO' then return; end if;
  update grapple.pedidos set status = 'CANCELADO', cancelado_em = now(), motivo_cancelamento = trim(p_motivo) where id = p_id;
  update grapple.orcamentos set status = 'APROVADO', pedido_id = null, atualizado_em = now() where pedido_id = p_id;
end $$;

-- ---------- Views ----------
create or replace view grapple.v_orcamento_itens with (security_invoker = true) as
select i.*,
  coalesce(p.adicional, 0) as valor_adicional,
  coalesce(gr.total_grade, i.quantidade * i.valor_unitario) + i.quantidade * coalesce(p.adicional, 0) as total
from grapple.orcamento_itens i
left join (select item_id, sum(valor_adicional) adicional from grapple.orcamento_item_personalizacoes group by item_id) p on p.item_id = i.id
left join (select g.item_id, sum(g.quantidade * coalesce(g.valor_unitario, it.valor_unitario)) total_grade
             from grapple.orcamento_item_grade g join grapple.orcamento_itens it on it.id = g.item_id group by g.item_id) gr on gr.item_id = i.id;

create or replace view grapple.v_orcamentos with (security_invoker = true) as
select o.*,
  coalesce(t.subtotal, 0) as subtotal,
  coalesce(t.subtotal, 0) - o.desconto as total,
  coalesce(t.pecas, 0)::int as pecas,
  coalesce(t.itens, 0)::int as itens,
  not (o.pdf_revisao is distinct from o.revisao) as pdf_atualizado,
  p.numero as pedido_numero,
  o.data + o.validade_dias as valido_ate,
  (o.status in ('ELABORACAO', 'ENVIADO') and o.data + o.validade_dias < grapple.hoje()) as vencido
from grapple.orcamentos o
left join (select orcamento_id, sum(total) subtotal, sum(quantidade) filter (where tipo = 'PRODUTO') pecas, count(*) itens
             from grapple.v_orcamento_itens group by orcamento_id) t on t.orcamento_id = o.id
left join grapple.pedidos p on p.id = o.pedido_id;

create or replace view grapple.v_pedidos with (security_invoker = true) as
select p.*, o.numero as orcamento_numero,
  coalesce(t.subtotal, 0) + p.frete - p.desconto as total,
  coalesce(t.pecas, 0)::int as pecas
from grapple.pedidos p
left join grapple.orcamentos o on o.id = p.orcamento_id
left join (select pedido_id, sum(quantidade * (valor_unitario + valor_adicional)) subtotal,
                  sum(quantidade) filter (where tipo = 'PRODUTO') pecas
             from grapple.pedido_itens group by pedido_id) t on t.pedido_id = p.id;

-- ---------- Segurança ----------
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'grapple' loop
    execute format('alter table grapple.%I enable row level security', t);
    execute format('revoke all on grapple.%I from anon, public', t);
    execute format('grant select on grapple.%I to authenticated', t);
  end loop;
end $$;
grant select on grapple.v_orcamentos, grapple.v_orcamento_itens, grapple.v_pedidos to authenticated;
revoke all on grapple.v_orcamentos, grapple.v_orcamento_itens, grapple.v_pedidos from anon;

-- leitura: qualquer usuário ativo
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

-- escrita direta só nos cadastros (orçamentos e pedidos só mudam pelas funções acima)
do $$ declare t text; begin
  foreach t in array array['clientes', 'produtos', 'tecidos', 'cores', 'tamanhos', 'vendedores', 'formas_pagamento'] loop
    execute format('grant insert, update, delete on grapple.%I to authenticated', t);
    execute format('create policy cadastros_insere on grapple.%I for insert to authenticated with check ((select grapple.tem_perfil(''cadastros'')))', t);
    execute format('create policy cadastros_altera on grapple.%I for update to authenticated using ((select grapple.tem_perfil(''cadastros''))) with check ((select grapple.tem_perfil(''cadastros'')))', t);
    execute format('create policy cadastros_exclui on grapple.%I for delete to authenticated using ((select grapple.tem_perfil(''cadastros'')))', t);
  end loop;
end $$;
-- o comercial também cadastra e corrige clientes direto do orçamento
create policy comercial_insere on grapple.clientes for insert to authenticated with check ((select grapple.tem_perfil('comercial')));
create policy comercial_altera on grapple.clientes for update to authenticated using ((select grapple.tem_perfil('comercial'))) with check ((select grapple.tem_perfil('comercial')));

-- funções: só usuários logados; as internas ninguém chama pela API
revoke execute on all functions in schema grapple from public, anon;
grant execute on all functions in schema grapple to authenticated;
revoke execute on function grapple._criar_conta_auth(text, text) from authenticated;
revoke execute on function grapple.trg_auditoria() from authenticated;
