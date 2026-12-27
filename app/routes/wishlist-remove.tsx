import { Form, Link } from "react-router";
import type { Route } from "./+types/wishlist-remove";
import { leaveWishlist, wishlistEntry } from "~/.server/wishlist";
import { site } from "~/lib/site";

export const meta: Route.MetaFunction = () => [{ title: `Wishlist · ${site.name}` }, { name: "robots", content: "noindex" }];

const TOKEN = /^[A-Za-z0-9_-]{32,64}$/;

export async function loader({ params }: Route.LoaderArgs) {
  return { entry: TOKEN.test(params.token) ? await wishlistEntry(params.token) : null };
}

export async function action({ params }: Route.ActionArgs) {
  if (TOKEN.test(params.token)) await leaveWishlist(params.token);
  return { removed: true };
}

export default function WishlistRemove({ loaderData }: Route.ComponentProps) {
  const { entry } = loaderData;
  return (
    <main className="wrap max-w-3xl pb-10 pt-16 md:pt-24">
      <h1 className="text-[clamp(2.6rem,6vw,4.5rem)] font-extrabold leading-[0.98] tracking-[-0.035em]">
        {entry ? "Take this off your wishlist?" : "You're not on this wishlist."}
      </h1>
      <p className="mt-6 max-w-[38rem] text-[1.12rem] leading-relaxed text-graphite">
        {entry ? `We'll delete your email from the list for ${entry.title}.` : "Your email isn't stored for this skill, so we won't write to you about it."}
      </p>
      {entry ? (
        <Form method="post" className="mt-8"><button className="btn btn-ink btn-lg">Delete my email</button></Form>
      ) : (
        <Link to="/skills" className="btn btn-line btn-lg mt-8">Browse the catalog</Link>
      )}
    </main>
  );
}
