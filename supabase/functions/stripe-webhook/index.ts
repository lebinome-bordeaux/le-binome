// Reçoit la confirmation de paiement de Stripe et engage l'athlète (dossard attribué).
// Secrets : STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET. Déployer avec --no-verify-jwt.
import Stripe from "npm:stripe@17.5.0";
import { createClient } from "npm:@supabase/supabase-js@2.47.10";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, { apiVersion: "2024-12-18.acacia" });
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

Deno.serve(async (req) => {
  const sig = req.headers.get("stripe-signature");
  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(body, sig!, Deno.env.get("STRIPE_WEBHOOK_SECRET")!);
  } catch {
    return new Response("Signature invalide", { status: 400 });
  }
  const s = event.data.object as Stripe.Checkout.Session;
  const regId = s.metadata?.registration_id;
  if (!regId) return new Response("ok");

  if (event.type === "checkout.session.completed" && s.payment_status === "paid") {
    await db.from("registrations").update({ status: "paid" }).eq("id", regId).eq("status", "pending");
    await db.rpc("engage_registration", { p_reg: regId });
  }
  if (event.type === "checkout.session.expired") {
    await db.from("registrations").update({ status: "refused" }).eq("id", regId).eq("status", "pending");
  }
  return new Response("ok");
});
