-- Plateforme d'événements hybrides : schéma initial
-- Site public (inscriptions, bénévoles, résultats), appli juges, espace admin.

create extension if not exists pgcrypto;

-- ---------- Équipe (admins et juges) ----------
create table public.staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('admin','judge')),
  display_name text,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where user_id = auth.uid() and role = 'admin')
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where user_id = auth.uid())
$$;

-- ---------- Salles partenaires ----------
create table public.gyms (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  city text,
  color text not null default '#c87472',
  share_mode text not null default 'percent' check (share_mode in ('percent','per_athlete')),
  share_value numeric not null default 40,      -- 40 (%) ou 8 (€ par athlète)
  created_at timestamptz not null default now()
);

-- ---------- Événements ----------
create table public.events (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid references public.gyms(id) on delete set null,
  slug text not null unique,
  name text not null,
  event_date date,
  format text not null default 'ATHX',
  status text not null default 'draft' check (status in ('draft','open','closed','live','done')),
  description text,
  price_solo_cents int not null default 0,
  price_duo_cents int not null default 7000,
  capacity_per_division int not null default 16,
  divisions jsonb not null default '["Binôme Homme","Binôme Femme","Binôme Mixte"]',
  zones jsonb not null default '[["Échauffement",30],["Force",20],["Ravitaillement",10],["Endurance",24],["Récupération",30],["Metcon X",25]]',
  lanes int not null default 8,
  volunteers_needed int not null default 18,
  volunteer_roles jsonb not null default '["Juge","Accueil / check-in","Montage / démontage","Ravitaillement","Chrono / saisie","Photo / vidéo"]',
  volunteer_slots jsonb not null default '["Montage la veille","Matin","Après-midi","Démontage"]',
  promo_codes jsonb not null default '[]',      -- [{"code":"MLX10","off_cents":1000}]
  created_at timestamptz not null default now()
);

-- ---------- Inscriptions athlètes (données personnelles : jamais publiques) ----------
create table public.registrations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  division text not null,
  first_name text not null,
  last_name text not null,
  email text not null,
  phone text,
  partner_first_name text,
  partner_last_name text,
  partner_email text,
  club text,
  promo_code text,
  amount_cents int not null,
  status text not null default 'pending' check (status in ('pending','paid','validated','refused','refunded')),
  stripe_session_id text unique,
  waiver_accepted_at timestamptz not null,
  image_consent boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.registrations(event_id, status);

-- ---------- Vagues ----------
create table public.heats (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  planned_start time,
  started_at timestamptz,
  sort int not null default 0
);

-- ---------- Engagés (public : pas de coordonnées) ----------
create table public.athletes (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  registration_id uuid unique references public.registrations(id) on delete set null,
  bib int not null,
  name text not null,
  division text not null,
  heat_id uuid references public.heats(id) on delete set null,
  lane int,
  checked_in boolean not null default false,
  unique (event_id, bib)
);

-- ---------- Scores ----------
create table public.scores (
  athlete_id uuid primary key references public.athletes(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  press numeric, squat numeric, dl1 numeric, dl2 numeric,
  ski_m int,
  metcon_s numeric,
  metcon_reps_left int,
  validated boolean not null default false,
  judge_id uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

-- ---------- Bénévoles (données personnelles : jamais publiques) ----------
create table public.volunteers (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  first_name text not null,
  last_name text not null,
  email text not null,
  phone text,
  roles text[] not null default '{}',
  slots text[] not null default '{}',
  experienced_judge boolean not null default false,
  brought_by_registration uuid references public.registrations(id) on delete set null,
  mission text,
  created_at timestamptz not null default now()
);

-- ---------- Annonces ----------
create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now()
);

-- ---------- Sécurité (RLS) ----------
alter table public.staff enable row level security;
alter table public.gyms enable row level security;
alter table public.events enable row level security;
alter table public.registrations enable row level security;
alter table public.heats enable row level security;
alter table public.athletes enable row level security;
alter table public.scores enable row level security;
alter table public.volunteers enable row level security;
alter table public.announcements enable row level security;

-- Équipe
create policy staff_self_read on public.staff for select using (user_id = auth.uid() or public.is_admin());
create policy staff_admin_all on public.staff for all using (public.is_admin()) with check (public.is_admin());

-- Lecture publique de ce qui s'affiche sur le site
create policy gyms_public_read on public.gyms for select using (true);
create policy events_public_read on public.events for select using (status <> 'draft' or public.is_staff());
create policy heats_public_read on public.heats for select using (true);
create policy athletes_public_read on public.athletes for select using (true);
create policy scores_public_read on public.scores for select using (true);
create policy announcements_public_read on public.announcements for select using (true);

-- Admin : tout
create policy gyms_admin on public.gyms for all using (public.is_admin()) with check (public.is_admin());
create policy events_admin on public.events for all using (public.is_admin()) with check (public.is_admin());
create policy registrations_admin on public.registrations for all using (public.is_admin()) with check (public.is_admin());
create policy heats_admin on public.heats for all using (public.is_admin()) with check (public.is_admin());
create policy athletes_admin on public.athletes for all using (public.is_admin()) with check (public.is_admin());
create policy scores_admin on public.scores for all using (public.is_admin()) with check (public.is_admin());
create policy volunteers_admin on public.volunteers for all using (public.is_admin()) with check (public.is_admin());
create policy announcements_admin on public.announcements for all using (public.is_admin()) with check (public.is_admin());

-- Juges : saisir les scores, lancer les vagues, pointer les présents
create policy scores_judge_insert on public.scores for insert with check (public.is_staff());
create policy scores_judge_update on public.scores for update using (public.is_staff()) with check (public.is_staff());
create policy heats_judge_update on public.heats for update using (public.is_staff()) with check (public.is_staff());
create policy athletes_judge_update on public.athletes for update using (public.is_staff()) with check (public.is_staff());

-- Public : inscription bénévole si l'événement est ouvert
create policy volunteers_public_insert on public.volunteers for insert
  with check (exists (select 1 from public.events e where e.id = event_id and e.status in ('open','live')));
-- Les inscriptions athlètes passent par la fonction create-checkout (Stripe), jamais en écriture directe.

-- Les juges ne modifient que le pointage (athlètes) et le départ (vagues) ; l'admin modifie tout
create or replace function public.guard_athletes() returns trigger
language plpgsql security definer set search_path = public as $$
declare c boolean := new.checked_in;
begin
  if not public.is_admin() then new := old; new.checked_in := c; end if;
  return new;
end $$;
create trigger athletes_guard before update on public.athletes for each row execute function public.guard_athletes();

create or replace function public.guard_heats() returns trigger
language plpgsql security definer set search_path = public as $$
declare s timestamptz := new.started_at;
begin
  if not public.is_admin() then new := old; new.started_at := s; end if;
  return new;
end $$;
create trigger heats_guard before update on public.heats for each row execute function public.guard_heats();

-- ---------- Fonctions publiques sans fuite de données ----------
-- Places prises par catégorie (inscriptions non refusées)
create or replace function public.places_taken(p_event uuid)
returns table(division text, taken bigint)
language sql stable security definer set search_path = public as $$
  select division, count(*) from registrations
  where event_id = p_event and status in ('pending','paid','validated')
    and (status <> 'pending' or created_at > now() - interval '30 minutes')
  group by division
$$;

-- Suivi de son inscription avec l'identifiant reçu par mail
create or replace function public.registration_status(p_id uuid)
returns table(first_name text, partner_first_name text, division text, amount_cents int, status text, bib int, heat text, lane int)
language sql stable security definer set search_path = public as $$
  select r.first_name, r.partner_first_name, r.division, r.amount_cents, r.status, a.bib, h.name, a.lane
  from registrations r
  left join athletes a on a.registration_id = r.id
  left join heats h on h.id = a.heat_id
  where r.id = p_id
$$;

grant execute on function public.places_taken(uuid) to anon, authenticated;
grant execute on function public.registration_status(uuid) to anon, authenticated;

-- Engagement automatique après paiement (appelé par le webhook Stripe)
create or replace function public.engage_registration(p_reg uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare r registrations; v_bib int; v_id uuid;
begin
  select * into r from registrations where id = p_reg for update;
  if r.id is null then return null; end if;
  select id into v_id from athletes where registration_id = p_reg;
  if v_id is not null then return v_id; end if;
  select coalesce(max(bib), 100) + 1 into v_bib from athletes where event_id = r.event_id;
  insert into athletes(event_id, registration_id, bib, name, division)
  values (r.event_id, r.id, v_bib,
    r.first_name || ' ' || r.last_name ||
      coalesce(' & ' || nullif(trim(coalesce(r.partner_first_name,'') || ' ' || coalesce(r.partner_last_name,'')), ''), ''),
    r.division)
  returning id into v_id;
  update registrations set status = 'validated' where id = p_reg;
  return v_id;
end $$;
revoke execute on function public.engage_registration(uuid) from public, anon, authenticated;

-- ---------- Temps réel pour le chrono, les scores et l'écran géant ----------
alter publication supabase_realtime add table public.scores, public.heats, public.athletes, public.announcements;
