import { env } from "cloudflare:workers";
import { data, Link } from "react-router";
import type { Route } from "./+types/legal";
import { formatDate } from "~/lib/format";
import { site } from "~/lib/site";
import { adNetworksOn } from "~/.server/ads";
import { useGate } from "~/components/Access";

/**
 * Terms, Privacy and Refund pages. One module, mounted three times in routes.ts.
 * These are starting templates written for a small digital-goods store; have them
 * checked for your country before relying on them.
 */

const pages = {
  terms: "Terms of sale",
  privacy: "Privacy policy",
  refunds: "Refund policy",
} as const;
type Page = keyof typeof pages;

const pageFromUrl = (url: string) => new URL(url).pathname.replace("/", "") as Page;

export async function loader({ request }: Route.LoaderArgs) {
  const page = pageFromUrl(request.url);
  if (!(page in pages)) throw data("Not found", { status: 404 });
  return { page, support: String(env.SUPPORT_EMAIL || ""), ads: adNetworksOn() };
}

export const meta: Route.MetaFunction = ({ loaderData }) => [
  { title: `${loaderData ? pages[loaderData.page] : "Legal"} · ${site.name}` },
];

export default function Legal({ loaderData }: Route.ComponentProps) {
  const { page, support, ads } = loaderData;
  const s = site.legal;
  const gate = useGate();
  const mail = <a href={`mailto:${support}`} className="text-link underline underline-offset-4">{support}</a>;
  return (
    <main className="wrap max-w-3xl pt-12 md:pt-16">
      <nav aria-label="Legal pages" className="flex flex-wrap gap-x-5 gap-y-1 text-[0.95rem]">
        {(Object.keys(pages) as Page[]).map((k) => (
          <Link key={k} to={`/${k}`} aria-current={k === page ? "page" : undefined} className={k === page ? "font-semibold text-ink underline underline-offset-4" : "text-graphite hover:text-ink"}>
            {pages[k]}
          </Link>
        ))}
      </nav>
      <h1 className="mt-6 text-5xl font-extrabold">{pages[page]}</h1>
      <p className="mt-3 text-graphite">Last updated {formatDate(Date.parse(s.updated))}</p>

      <article className="prose-skill mt-10">
        {page === "terms" && (
          <>
            <p>
              These terms apply when you download or buy a skill from {site.name}. The seller is {s.sellerName}, {s.address}, {s.country}. Contact: {mail}.
            </p>
            <h2>What you get</h2>
            <p>
              A skill is a digital package (a zip file) containing instructions, scripts and files for use with Claude by Anthropic. After paying you
              receive a private download page. It always serves the newest version of the skill you bought.
            </p>
            {gate && (
              <>
                <h2>Normal price and subscriber price</h2>
                <p>
                  Anyone can buy a paid skill at the normal price. People who subscribe to {gate.channel.name} on YouTube, and whose request we have
                  approved, pay the subscriber price where a skill has one and can download the free skills. Subscribing is free. We check each
                  screenshot by hand and may decline a request, or close access that was opened with a false or borrowed screenshot. Closing access
                  never affects skills you have already bought. The price can't be changed after a purchase. YouTube is not involved in this store.
                </p>
              </>
            )}
            <h2>Prices and payment</h2>
            <p>
              Prices are shown in {site.currency.toUpperCase()} and include any taxes shown at checkout. Payment is processed by Stripe; we never see or
              store your card details.
            </p>
            <h2>Delivery</h2>
            <p>
              Delivery is immediate: the download is available as soon as Stripe confirms your payment. By buying, you ask us to deliver the digital
              content right away. See the <Link to="/refunds">refund policy</Link> for what that means for withdrawal and refunds.
            </p>
            <h2>Licence: one person</h2>
            <p>Each purchase is a personal, non-transferable licence for one person, the buyer.</p>
            <ul>
              <li>You may use the skill for your own work, including commercial work, on your own devices and accounts.</li>
              <li>You may change it for your own use.</li>
              <li>
                You may not share, give, resell, upload or publish the skill, any part of it or your download link, in original or changed form,
                and you may not let other people use your copy. A team needs one licence per person.
              </li>
            </ul>
            <h2>How we protect skills</h2>
            <ul>
              <li>Every paid download is marked with your licence ID and email, in visible and hidden places. Removing these marks is a breach of this licence.</li>
              <li>Downloading on a new browser needs a one-time code sent to your purchase email.</li>
              <li>Each version can be downloaded a limited number of times, and there's a daily limit. Ask us if you need more.</li>
            </ul>
            <p>
              If a copy of a skill is found outside your licence, we may switch off downloads and updates for that purchase without a refund, and
              take further action where the law allows.
            </p>
            <h2>Reviews</h2>
            <p>
              Reviews must be honest and about the skill. We may hide reviews that are abusive, off-topic, contain links or personal data, or look
              fake. Reviews of paid skills come only from verified buyers.
            </p>
            <h2>No guarantee of results</h2>
            <p>
              Skills guide an AI model whose output can vary. We describe each skill accurately, but we can't guarantee a specific result. Check the
              output before you rely on it. Claude is a trademark of Anthropic, PBC; {site.name} isn't affiliated with Anthropic.
            </p>
            <h2>Liability</h2>
            <p>
              Nothing in these terms limits rights you have by law as a consumer. Otherwise, our total liability for a purchase is limited to the
              amount you paid for it.
            </p>
            <h2>Changes</h2>
            <p>We may update these terms. The version in force when you bought applies to that purchase.</p>
          </>
        )}

        {page === "privacy" && (
          <>
            <p>
              {s.sellerName} ({s.address}, {s.country}) runs {site.name} and is responsible for your personal data. Questions or requests: {mail}.
            </p>
            <h2>What we collect, and why</h2>
            <ul>
              <li>
                <strong>Purchases:</strong> your email, the skill, the amount and Stripe's payment reference. Used to deliver the skill, resend your
                links and handle refunds. Kept as long as we must keep sales records by law.
              </li>
              {gate && (
                <li>
                  <strong>Access requests:</strong> your email, your YouTube name, the screenshot you send, the country your connection comes from and
                  our decision. Used to check that you subscribe to our channel, give you the subscriber price and email you the result. The screenshot is
                  deleted 30 days after we decide; the rest is kept until you ask us to delete it. Crop out anything you don't want us to see.
                </li>
              )}
              <li>
                <strong>Wishlist:</strong> your email and the skill you're waiting for. Used for one email when that skill comes out. That
                email has a link that deletes your address, or ask us at any time.
              </li>
              <li>
                <strong>Reviews:</strong> the name you choose, your rating and text (public), and your email (never shown). Kept until you ask us to
                delete it.
              </li>
              <li>
                <strong>Downloads:</strong> date, skill version, your IP address and the country your connection comes from. Used for download
                limits, statistics and to detect shared download links. Your licence ID and email are written into the files you download, so a
                leaked copy can be traced to its purchase.
              </li>
              <li>
                <strong>Security:</strong> your IP address, briefly, to limit repeated sign-in, review and checkout attempts.
              </li>
              <li>
                <strong>Visits (analytics):</strong> the pages you view and for how long, the site that sent you, your approximate
                location (city level, from your connection), your device type, browser and operating system, and actions such as
                searches, downloads and purchases. We use this to understand which skills interest people and to improve the store
                (our legitimate interest). We don't use cookies for this and we don't store your IP address: a visit is grouped with
                a one-way code made from your connection and browser that changes every month. If you buy, the visit is linked to
                your order. Your browser's Global Privacy Control or Do Not Track setting turns this off. Kept for 13 months.
              </li>
            </ul>
            <h2>Who processes it</h2>
            <ul>
              <li>Stripe (payments): stripe.com/privacy</li>
              <li>Cloudflare (hosting, storage, spam protection): cloudflare.com/privacypolicy</li>
              <li>Resend (sending emails): resend.com/legal/privacy-policy</li>
              {ads.adsense && <li>Google AdSense (advertising): policies.google.com/technologies/partner-sites</li>}
              {ads.carbon && <li>Carbon Ads by BuySellAds (advertising): buysellads.com/privacy</li>}
            </ul>
            <h2>Cookies</h2>
            {(ads.adsense || ads.carbon) && (
              <p>
                <strong>Advertising:</strong> the catalog, skill and home pages show ads, which pay for the free skills. Ads never appear in the
                studio, on download pages or after checkout.{" "}
                {ads.adsense &&
                  "Google and its partners may set cookies or use similar technology to show ads and measure them, and personalise ads only with your consent, which you give or refuse in the message shown on your first visit and can change at any time. Manage Google ad personalisation at adssettings.google.com. "}
                {ads.carbon && "Carbon Ads shows one ad based on the page you're reading and doesn't use tracking cookies."}
              </p>
            )}
            <p>
              {ads.adsense ? "Apart from advertising, the store sets no tracking cookies," : "The store sets no tracking or advertising cookies,"} and visitor statistics work without cookies. Your download page sets one
              cookie to remember a browser you've confirmed with an email code.{" "}
              {gate &&
                "Three more cookies remember that you went straight to the store (7 days), which access request is yours, and that you've seen our approval message (both 400 days). "}
              Stripe sets cookies on its own checkout page to prevent fraud.
              The creator studio uses one sign-in cookie.
            </p>
            <h2>Your rights</h2>
            <p>
              You can ask to see, correct or delete your data, or object to how we use it, by emailing {mail}. You can also complain to your data
              protection authority.
            </p>
          </>
        )}

        {page === "refunds" && (
          <>
            <h2>Our promise</h2>
            <p>
              If a paid skill doesn't work as described and we can't fix it, email {mail} within 14 days of buying and we'll refund you in full.
              Include your order number from the download page.
            </p>
            <h2>Withdrawal right for digital content</h2>
            <p>
              Skills are digital content delivered immediately. At checkout you ask for immediate delivery and confirm that you lose the statutory
              withdrawal right once the download starts. If you haven't downloaded the skill yet, you can still cancel within 14 days for a full
              refund.
            </p>
            <h2>How refunds work</h2>
            <ul>
              <li>Refunds go back to the original payment method through Stripe, usually within 5–10 business days.</li>
              <li>A refunded purchase's download link stops working.</li>
              <li>Free skills don't involve payment, so there's nothing to refund.</li>
            </ul>
          </>
        )}
      </article>
    </main>
  );
}
