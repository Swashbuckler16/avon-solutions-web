import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "./db.ts";
import { InputError } from "./orders.ts";
import { sessionUser, type User } from "./auth-core.ts";

export const COOKIE = "avon_session";
export async function currentUser() {
  const jar = await cookies();
  const user = sessionUser(getDb(), jar.get(COOKIE)?.value);
  if (!user) return null;
  if (/^(admin|operator|viewer)@avon\.local$/.test(user.email) && /^Avon (Admin|Operator|Viewer)$/.test(user.name))
    user.name = user.name.replace("Avon ", "Cloudhandz ");
  const preference = jar.get(`avon_samples_${process.env.AVON_PORT || "3000"}_${user.id}`)?.value;
  return { ...user, hideSamples: preference ? preference === "hide" : process.env.AVON_HIDE_SAMPLES === "1" };
}
export async function requireUser() {
  const user = await currentUser();
  if (!user) redirect("/login");
  return user;
}

export async function recheckUser(user: User) {
  const current = await currentUser();
  if (!current || current.id !== user.id || current.role !== user.role || current.customer_id !== user.customer_id)
    throw new InputError("Access changed. Reload before continuing.", 403);
}
