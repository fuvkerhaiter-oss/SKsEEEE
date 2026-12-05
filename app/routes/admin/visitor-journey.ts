import type { Route } from "./+types/visitor-journey";
import { requireAdmin } from "~/.server/auth";
import { journey } from "~/.server/analytics";

/** Pages and actions of one visit, loaded when a row on the Visitors page is opened. */
export async function loader({ request, params }: Route.LoaderArgs) {
  await requireAdmin(request);
  if (!/^[a-f0-9]{32}$/.test(params.id)) return { steps: [] };
  return { steps: await journey(params.id) };
}
