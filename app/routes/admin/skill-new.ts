import { redirect } from "react-router";
import type { Route } from "./+types/skill-new";
import { requireAdmin } from "~/.server/auth";
import * as db from "~/.server/db";

export async function action({ request }: Route.ActionArgs) {
  await requireAdmin(request);
  const id = await db.createDraftSkill();
  return redirect(`/admin/skills/${id}?new=1`);
}

export async function loader() {
  return redirect("/admin/skills");
}
