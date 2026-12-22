import Image from "next/image";
import Link from "next/link";
import Explainer from "@/components/landing/Explainer";
import SettledLogo from "@/components/common/SettledLogo";
import SellerOptions from "@/components/landing/SellerOptions";
import BuyingBrief from "@/components/landing/BuyingBrief";
import styles from "@/components/landing/Marketplace.module.scss";

export const metadata = {
  title: "Settled | What would make you move?",
  description: "Plan your sale from choosing an agent through to settlement, explore options for your land, or build a private buying brief to share with your agent.",
};

export default function HomePage() {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link href="/" aria-label="Settled home"><SettledLogo width={114} height={43} priority /></Link>
        <nav aria-label="Main navigation">
          <Link href="/reports">Property reports</Link>
          <Link href="/dashboard">Dashboard</Link>
          <a href="#sellers">For sellers</a>
          <a href="#buyers">For buyers</a>
          <Link href="/demo">Seller &amp; agent guide</Link>
        </nav>
        <Link className={styles.signIn} href="/signin">Sign in <span aria-hidden="true">↗</span></Link>
      </header>

      <div className={styles.frame}>
        <div className={styles.intro}>
          <h1>What would make <em>you move?</em></h1>
        </div>

        <div className={styles.pair}>
          <section className={styles.panel} id="sellers" aria-labelledby="seller-heading">
            <div className={styles.photo}>
              <Image fill priority sizes="(max-width: 700px) 100vw, 50vw" src="/assets/images/blog/blog_img_14.jpg" alt="Two people reviewing their plans together at a laptop" />
              <span className={styles.role}>For sellers</span>
              <Explainer audience="seller" onPhoto />
            </div>
            <div className={styles.panelBody}>
              <h2 id="seller-heading">Know your <em>next step.</em></h2>
              <p>From choosing an agent to settlement, see what comes next and who’s doing what. Selling land? Explore subdivision or a joint venture.</p>
              <SellerOptions />
            </div>
          </section>

          <section className={styles.panel} id="buyers" aria-labelledby="buyer-heading">
            <div className={styles.photo}>
              <Image fill priority sizes="(max-width: 700px) 100vw, 50vw" src="/assets/images/media/img_43.jpg" alt="A couple receiving the keys to their home" />
              <span className={styles.role}>For buyers</span>
              <Explainer audience="buyer" onPhoto />
            </div>
            <div className={styles.panelBody}>
              <h2 id="buyer-heading">Tell your agent <em>what fits.</em></h2>
              <p>Put your suburbs, budget, must-haves and timing into one private brief. Download it and share it with the agent you choose.</p>
              <BuyingBrief />
            </div>
          </section>
        </div>

        <section className={styles.linked} aria-labelledby="linked-heading">
          <h2 id="linked-heading">Buying and selling <em>together?</em></h2>
          <div>
            <p>If your next purchase depends on selling first, put that timing in your buying brief so your agent can plan both moves with you.</p>
            <Link href="/demo">See the seller &amp; agent guide <span aria-hidden="true">↗</span></Link>
          </div>
        </section>
      </div>

      <footer className={styles.footer}>
        <SettledLogo width={95} height={36} />
        <Link href="/signin">Sign in <span aria-hidden="true">↗</span></Link>
      </footer>
    </main>
  );
}
