import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "./db.ts";
import { InputError } from "./orders.ts";
import { sessionUser, type User } from "./auth-core.ts";

export const COOKIE = "avon_session";
export async function currentUser() {
  return sessionUser(getDb(), (await cookies()).get(COOKIE)?.value);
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
