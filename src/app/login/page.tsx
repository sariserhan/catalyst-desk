import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/client";
import { login } from "@/server/actions";
import { currentOwner } from "@/server/auth";
export const metadata: Metadata = { title: "Sign in" };
export default async function Login() {
  if (await currentOwner().catch(() => false)) redirect("/");
  return (
    <main className="mx-auto flex min-h-dvh max-w-xs flex-col justify-center px-4">
      <h1>Catalyst Desk</h1>
      <ActionForm action={login} className="mt-6 space-y-3">
        <label className="block text-sm font-medium" htmlFor="password">
          Password
        </label>
        <input id="password" name="password" type="password" autoComplete="current-password" required maxLength={256} className="field" />
        <button className="btn btn-main w-full">Sign in</button>
      </ActionForm>
    </main>
  );
}
