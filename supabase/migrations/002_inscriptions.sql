-- Remise bénévole, paiement manuel ou Stripe, inscription publique sécurisée, gestion de l'équipe

alter table public.events
  add column payment_mode text not null default 'manual' check (payment_mode in ('manual','stripe')),
  add column volunteer_discount_cents int not null default 1000,
  add column payment_info text;

alter table public.registrations
  add column volunteer_first_name text,
  add column volunteer_last_name text,
  add column volunteer_email text,
  add column volunteer_phone text;

-- Inscription d'un binôme depuis le site (paiement manuel ; le mode Stripe passe par la fonction create-checkout)
create or replace function public.register_team(p jsonb)
returns table(id uuid, amount_cents int)
language plpgsql security definer set search_path = public as $$
declare
  ev events; v_div text; v_taken bigint; v_amount int; v_code text; v_off int; v_id uuid;
  v_vol boolean;
begin
  select * into ev from events where events.id = (p->>'event_id')::uuid;
  if ev.id is null or ev.status <> 'open' then raise exception 'Les inscriptions ne sont pas ouvertes pour cet événement.'; end if;
  v_div := left(trim(p->>'division'), 120);
  if not (ev.divisions ? v_div) then raise exception 'Catégorie inconnue.'; end if;
  if coalesce(trim(p->>'first_name'),'') = '' or coalesce(trim(p->>'last_name'),'') = ''
     or coalesce(p->>'email','') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Nom, prénom et e-mail valides obligatoires.';
  end if;
  if coalesce((p->>'waiver')::boolean, false) is not true then raise exception 'Le règlement et la décharge doivent être acceptés.'; end if;
  if v_div ~* 'bin[oô]me|duo' and coalesce(trim(p->>'partner_first_name'),'') = '' then raise exception 'Indiquez le nom de votre binôme.'; end if;

  select coalesce(sum(t.taken),0) into v_taken from places_taken(ev.id) t where t.division = v_div;
  if v_taken >= ev.capacity_per_division then raise exception 'Cette catégorie est complète.'; end if;

  v_amount := case when v_div ~* 'bin[oô]me|duo' then ev.price_duo_cents else ev.price_solo_cents end;
  v_code := upper(nullif(trim(p->>'promo_code'),''));
  if v_code is not null then
    select (x->>'off_cents')::int into v_off from jsonb_array_elements(ev.promo_codes) x where upper(x->>'code') = v_code limit 1;
    if v_off is null then raise exception 'Code promo inconnu.'; end if;
    v_amount := v_amount - v_off;
  end if;
  v_vol := coalesce(trim(p->>'volunteer_first_name'),'') <> '' and coalesce(p->>'volunteer_email','') ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  if v_vol then v_amount := v_amount - ev.volunteer_discount_cents; end if;
  v_amount := greatest(v_amount, 0);

  insert into registrations(event_id, division, first_name, last_name, email, phone,
    partner_first_name, partner_last_name, partner_email, club, promo_code, amount_cents,
    waiver_accepted_at, image_consent,
    volunteer_first_name, volunteer_last_name, volunteer_email, volunteer_phone)
  values (ev.id, v_div, left(trim(p->>'first_name'),80), left(trim(p->>'last_name'),80), lower(left(trim(p->>'email'),200)),
    nullif(left(trim(p->>'phone'),30),''),
    nullif(left(trim(p->>'partner_first_name'),80),''), nullif(left(trim(p->>'partner_last_name'),80),''),
    nullif(lower(left(trim(p->>'partner_email'),200)),''), nullif(left(trim(p->>'club'),120),''),
    v_code, v_amount, now(), coalesce((p->>'image_consent')::boolean,false),
    case when v_vol then left(trim(p->>'volunteer_first_name'),80) end,
    case when v_vol then left(trim(p->>'volunteer_last_name'),80) end,
    case when v_vol then lower(left(trim(p->>'volunteer_email'),200)) end,
    case when v_vol then nullif(left(trim(p->>'volunteer_phone'),30),'') end)
  returning registrations.id into v_id;

  if v_vol then
    insert into volunteers(event_id, first_name, last_name, email, phone, brought_by_registration)
    values (ev.id, left(trim(p->>'volunteer_first_name'),80), coalesce(nullif(left(trim(p->>'volunteer_last_name'),80),''),'-'),
      lower(left(trim(p->>'volunteer_email'),200)), nullif(left(trim(p->>'volunteer_phone'),30),''), v_id);
  end if;

  if v_amount = 0 then perform engage_registration(v_id); end if;
  return query select v_id, v_amount;
end $$;
grant execute on function public.register_team(jsonb) to anon, authenticated;

-- Statut d'inscription enrichi (pour la page de suivi)
drop function public.registration_status(uuid);
create or replace function public.registration_status(p_id uuid)
returns table(event_name text, event_slug text, payment_mode text, payment_info text, first_name text, partner_first_name text,
  division text, amount_cents int, status text, bib int, heat text, planned_start time, lane int, volunteer_first_name text)
language sql stable security definer set search_path = public as $$
  select e.name, e.slug, e.payment_mode, e.payment_info, r.first_name, r.partner_first_name, r.division, r.amount_cents, r.status,
         a.bib, h.name, h.planned_start, a.lane, r.volunteer_first_name
  from registrations r
  join events e on e.id = r.event_id
  left join athletes a on a.registration_id = r.id
  left join heats h on h.id = a.heat_id
  where r.id = p_id
$$;
grant execute on function public.registration_status(uuid) to anon, authenticated;

-- Liste des comptes (pour donner le rôle juge ou admin), réservée aux admins
create or replace function public.list_accounts()
returns table(user_id uuid, email text, created_at timestamptz, role text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé aux administrateurs'; end if;
  return query select u.id, u.email::text, u.created_at, s.role from auth.users u left join staff s on s.user_id = u.id order by u.created_at desc;
end $$;
grant execute on function public.list_accounts() to authenticated;

-- Engager manuellement (admin) : paiement reçu hors ligne
create or replace function public.admin_engage(p_reg uuid)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé aux administrateurs'; end if;
  update registrations set status = 'paid' where id = p_reg and status = 'pending';
  return engage_registration(p_reg);
end $$;
grant execute on function public.admin_engage(uuid) to authenticated;
