-- Dépenses prévues de l'événement (calcul de la part de la salle)
alter table public.events add column expenses_cents int not null default 0;
