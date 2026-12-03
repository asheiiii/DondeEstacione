-- =============================================================================
-- ¿Dónde estacioné?
-- Esquema de tablas, funciones seguras, RLS y Realtime para Supabase
--
-- Instrucciones:
--   1. Abrí el SQL Editor de tu proyecto en Supabase (sin texto seleccionado).
--   2. Pegá este script completo y hacé clic en "Run".
-- =============================================================================

-- =============================================================================
-- PASO 1: CREAR TODAS LAS TABLAS Y COLUMNAS
-- =============================================================================

create table if not exists public.bubbles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 40),
  invite_code text not null unique check (char_length(invite_code) = 6),
  max_members integer not null default 10 check (max_members between 1 and 50),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.bubbles
  add column if not exists max_members integer not null default 10;

create table if not exists public.bubble_members (
  id uuid primary key default gen_random_uuid(),
  bubble_id uuid not null references public.bubbles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  alias text not null check (char_length(trim(alias)) between 1 and 30),
  joined_at timestamptz not null default now(),
  unique (bubble_id, user_id)
);

create table if not exists public.vehicles (
  id uuid primary key default gen_random_uuid(),
  bubble_id uuid not null references public.bubbles(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 32),
  lat double precision,
  lng double precision,
  note text not null default '',
  parked_at timestamptz,
  parked_by_id uuid references auth.users(id) on delete set null,
  parked_by_alias text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- =============================================================================
-- PASO 2: ÍNDICES
-- =============================================================================

create index if not exists idx_bubble_members_user on public.bubble_members(user_id);
create index if not exists idx_bubble_members_bubble on public.bubble_members(bubble_id);
create index if not exists idx_vehicles_bubble on public.vehicles(bubble_id);

-- =============================================================================
-- PASO 3: FUNCIONES SEGURAS (SECURITY DEFINER en plpgsql)
-- =============================================================================

create or replace function public.is_bubble_member(target_bubble_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  return exists (
    select 1
    from public.bubble_members
    where bubble_id = target_bubble_id
      and user_id = auth.uid()
  );
end;
$$;

create or replace function public.join_bubble_by_code(p_code text, p_alias text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_alias text := left(trim(coalesce(p_alias, '')), 20);
  v_bubble_id uuid;
  v_max_members integer;
  v_current_members integer;
begin
  if v_user_id is null then
    raise exception 'Sesión anónima requerida.';
  end if;

  if char_length(v_code) <> 6 then
    raise exception 'El código de invitación debe tener 6 caracteres.';
  end if;

  if char_length(v_alias) = 0 then
    raise exception 'Ingresá un alias válido.';
  end if;

  select id, coalesce(max_members, 10)
    into v_bubble_id, v_max_members
  from public.bubbles
  where invite_code = v_code
  limit 1;

  if v_bubble_id is null then
    raise exception 'No encontramos ninguna burbuja con el código %.', v_code;
  end if;

  if exists (
    select 1
    from public.bubble_members
    where bubble_id = v_bubble_id
      and user_id = v_user_id
  ) then
    raise exception 'Ya pertenecés a esta burbuja.';
  end if;

  select count(*) into v_current_members
  from public.bubble_members
  where bubble_id = v_bubble_id;

  if v_current_members >= v_max_members then
    raise exception 'Esta burbuja alcanzó el máximo de % miembros.', v_max_members;
  end if;

  insert into public.bubble_members (bubble_id, user_id, alias)
  values (v_bubble_id, v_user_id, v_alias);

  return v_bubble_id;
end;
$$;

create or replace function public.leave_bubble(p_bubble_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_deleted_count integer := 0;
  v_remaining integer := 0;
  v_bubble_deleted boolean := false;
begin
  if v_user_id is null then
    raise exception 'Sesión anónima requerida.';
  end if;

  delete from public.bubble_members
  where bubble_id = p_bubble_id
    and user_id = v_user_id;

  get diagnostics v_deleted_count = row_count;

  if v_deleted_count = 0 then
    raise exception 'No pertenecés a esta burbuja.';
  end if;

  select count(*) into v_remaining
  from public.bubble_members
  where bubble_id = p_bubble_id;

  if v_remaining = 0 then
    delete from public.bubbles
    where id = p_bubble_id;
    v_bubble_deleted := true;
  end if;

  return jsonb_build_object('bubble_deleted', v_bubble_deleted);
end;
$$;

grant execute on function public.is_bubble_member(uuid) to authenticated;
grant execute on function public.join_bubble_by_code(text, text) to authenticated;
grant execute on function public.leave_bubble(uuid) to authenticated;

-- =============================================================================
-- PASO 4: ROW LEVEL SECURITY (RLS) Y POLÍTICAS
-- =============================================================================

alter table public.bubbles enable row level security;
alter table public.bubble_members enable row level security;
alter table public.vehicles enable row level security;

-- Políticas para public.bubbles
drop policy if exists "bubbles_select_member" on public.bubbles;
create policy "bubbles_select_member" on public.bubbles
  for select to authenticated
  using (created_by = auth.uid() or public.is_bubble_member(id));

drop policy if exists "bubbles_insert_auth" on public.bubbles;
create policy "bubbles_insert_auth" on public.bubbles
  for insert to authenticated
  with check (created_by = auth.uid());

drop policy if exists "bubbles_update_member" on public.bubbles;
drop policy if exists "bubbles_update_creator" on public.bubbles;
create policy "bubbles_update_creator" on public.bubbles
  for update to authenticated
  using (created_by = auth.uid())
  with check (created_by = auth.uid());

drop policy if exists "bubbles_delete_creator" on public.bubbles;
create policy "bubbles_delete_creator" on public.bubbles
  for delete to authenticated
  using (created_by = auth.uid());

-- Políticas para public.bubble_members
drop policy if exists "members_select_same_bubble" on public.bubble_members;
create policy "members_select_same_bubble" on public.bubble_members
  for select to authenticated
  using (public.is_bubble_member(bubble_id));

drop policy if exists "members_insert_creator" on public.bubble_members;
create policy "members_insert_creator" on public.bubble_members
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.bubbles b
      where b.id = bubble_id and b.created_by = auth.uid()
    )
  );

drop policy if exists "members_update_own_alias" on public.bubble_members;
create policy "members_update_own_alias" on public.bubble_members
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "members_delete_self_or_creator" on public.bubble_members;
create policy "members_delete_self_or_creator" on public.bubble_members
  for delete to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.bubbles b
      where b.id = bubble_id and b.created_by = auth.uid()
    )
  );

-- Políticas para public.vehicles
drop policy if exists "vehicles_select_member" on public.vehicles;
create policy "vehicles_select_member" on public.vehicles
  for select to authenticated
  using (public.is_bubble_member(bubble_id));

drop policy if exists "vehicles_insert_member" on public.vehicles;
drop policy if exists "vehicles_insert_creator" on public.vehicles;
create policy "vehicles_insert_creator" on public.vehicles
  for insert to authenticated
  with check (
    exists (
      select 1 from public.bubbles b
      where b.id = bubble_id and b.created_by = auth.uid()
    )
  );

drop policy if exists "vehicles_update_member" on public.vehicles;
create policy "vehicles_update_member" on public.vehicles
  for update to authenticated
  using (public.is_bubble_member(bubble_id))
  with check (public.is_bubble_member(bubble_id));

drop policy if exists "vehicles_delete_member" on public.vehicles;
drop policy if exists "vehicles_delete_creator" on public.vehicles;
create policy "vehicles_delete_creator" on public.vehicles
  for delete to authenticated
  using (
    exists (
      select 1 from public.bubbles b
      where b.id = bubble_id and b.created_by = auth.uid()
    )
  );

-- =============================================================================
-- PASO 5: ACTIVAR SUPABASE REALTIME
-- =============================================================================

alter table public.bubbles replica identity full;
alter table public.vehicles replica identity full;
alter table public.bubble_members replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'bubbles'
  ) then
    alter publication supabase_realtime add table public.bubbles;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'vehicles'
  ) then
    alter publication supabase_realtime add table public.vehicles;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'bubble_members'
  ) then
    alter publication supabase_realtime add table public.bubble_members;
  end if;
end $$;
