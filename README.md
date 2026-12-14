# Le Binôme — plateforme d'événements hybrides

Site d'inscription, appli des juges, écran géant et espace d'organisation, reliés à une base Supabase (projet `le-binome-evenements`, région Paris).

## Pages
- `index.html` : site public (événements, inscription des binômes et des bénévoles, suivi d'inscription, résultats en direct)
- `juge.html` : appli des juges sur téléphone (chrono des vagues, saisie des scores, accueil)
- `ecran.html?e=<adresse-de-l-evenement>` : écran géant aux couleurs de la salle (chronos, classement, podium)
- `admin.html` : espace d'organisation (événements, salles, inscriptions, vagues, bénévoles, annonces, équipe)

## Base de données
`supabase/migrations/` : schéma, sécurité et fonctions, à appliquer dans l'ordre.

## Paiement Stripe (optionnel, par événement)
`supabase/functions/create-checkout` et `supabase/functions/stripe-webhook`.
Secrets à définir dans Supabase : `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SITE_URL`.
Tant qu'ils ne sont pas définis, laisser l'événement en paiement « manuel ».

La clé publique Supabase présente dans `assets/core.js` est faite pour être visible : la sécurité repose sur les règles d'accès de la base.
