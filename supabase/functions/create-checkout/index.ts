// Crée une inscription "en attente" et la session de paiement Stripe.
// Secrets à définir dans Supabase : STRIPE_SECRET_KEY, SITE_URL
import Stripe from "npm:stripe@17.5.0";
import { createClient } from "npm:@supabase/supabase-js@2.47.10";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, { apiVersion: "2024-12-18.acacia" });
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const SITE = Deno.env.get("SITE_URL")!;
const cors = {
  "Access-Control-Allow-Origin": new URL(SITE).origin,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (v: unknown, max = 120) => String(v ?? "").trim().slice(0, max);
const isDuo = (d: string) => /bin[oô]me|duo|pair/i.test(d);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée" }, 405);
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: "Requête illisible" }, 400); }

  const { data: ev } = await db.from("events").select("*").eq("id", clean(b.event_id, 40)).single();
  if (!ev || ev.status !== "open") return json({ error: "Les inscriptions ne sont pas ouvertes pour cet événement." }, 400);

  const division = clean(b.division);
  if (!(ev.divisions as string[]).includes(division)) return json({ error: "Catégorie inconnue." }, 400);
  const first = clean(b.first_name), last = clean(b.last_name), email = clean(b.email, 200).toLowerCase();
  if (!first || !last || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Nom, prénom et e-mail valides obligatoires." }, 400);
  if (b.waiver !== true) return json({ error: "Le règlement et la décharge doivent être acceptés." }, 400);
  const duo = isDuo(division);
  if (duo && !clean(b.partner_first_name)) return json({ error: "Indiquez le prénom et le nom de votre binôme." }, 400);

  const { data: taken } = await db.rpc("places_taken", { p_event: ev.id });
  const n = (taken ?? []).find((t: { division: string }) => t.division === division)?.taken ?? 0;
  if (n >= ev.capacity_per_division) return json({ error: "Cette catégorie est complète." }, 409);

  let amount = duo ? ev.price_duo_cents : ev.price_solo_cents;
  const code = clean(b.promo_code, 40).toUpperCase();
  if (code) {
    const p = (ev.promo_codes as { code: string; off_cents: number }[]).find((x) => x.code.toUpperCase() === code);
    if (!p) return json({ error: "Code promo inconnu." }, 400);
    amount = amount - p.off_cents;
  }
  const volFirst = clean(b.volunteer_first_name, 80), volMail = clean(b.volunteer_email, 200).toLowerCase();
  const vol = !!volFirst && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(volMail);
  if (vol) amount -= ev.volunteer_discount_cents;
  amount = Math.max(0, amount);

  const { data: reg, error } = await db.from("registrations").insert({
    event_id: ev.id, division, first_name: first, last_name: last, email,
    phone: clean(b.phone, 30) || null,
    partner_first_name: duo ? clean(b.partner_first_name) : null,
    partner_last_name: duo ? clean(b.partner_last_name) : null,
    partner_email: duo ? clean(b.partner_email, 200).toLowerCase() || null : null,
    club: clean(b.club) || null, promo_code: code || null, amount_cents: amount,
    waiver_accepted_at: new Date().toISOString(), image_consent: b.image_consent === true,
    volunteer_first_name: vol ? volFirst : null, volunteer_last_name: vol ? clean(b.volunteer_last_name, 80) || null : null,
    volunteer_email: vol ? volMail : null, volunteer_phone: vol ? clean(b.volunteer_phone, 30) || null : null,
  }).select("id").single();
  if (error || !reg) return json({ error: "Inscription impossible, réessayez." }, 500);
  if (vol) await db.from("volunteers").insert({ event_id: ev.id, first_name: volFirst, last_name: clean(b.volunteer_last_name, 80) || "-", email: volMail, phone: clean(b.volunteer_phone, 30) || null, brought_by_registration: reg.id });

  if (amount === 0) {
    await db.rpc("engage_registration", { p_reg: reg.id });
    return json({ url: `${SITE}/#/ok/${reg.id}` });
  }

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer_email: email,
    line_items: [{
      quantity: 1,
      price_data: { currency: "eur", unit_amount: amount, product_data: { name: `${ev.name} · ${division}` } },
    }],
    metadata: { registration_id: reg.id },
    expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
    success_url: `${SITE}/#/ok/${reg.id}`,
    cancel_url: `${SITE}/#/e/${encodeURIComponent(ev.slug)}`,
  });
  await db.from("registrations").update({ stripe_session_id: session.id }).eq("id", reg.id);
  return json({ url: session.url });
});
