import { redirect } from "react-router";
import { clearSessionCookie } from "~/.server/auth";

export async function action() {
  return redirect("/admin/login", { headers: { "Set-Cookie": clearSessionCookie() } });
}

export async function loader() {
  return redirect("/admin");
}
