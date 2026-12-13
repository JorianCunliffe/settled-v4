import Image from "next/image";
import Link from "next/link";
import SettledLogo from "@/components/common/SettledLogo";
import SellerOptions from "@/components/landing/SellerOptions";
import BuyingBrief from "@/components/landing/BuyingBrief";
import styles from "@/components/landing/Marketplace.module.scss";

export const metadata = {
  title: "Settled | What would make you move?",
  description: "Plan a standard sale, a linked move, a subdivision or a joint venture. Define the home you would buy and the terms that would make you sell.",
};

export default function HomePage() {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link href="/" aria-label="Settled home"><SettledLogo width={114} height={43} priority /></Link>
        <nav aria-label="Main navigation">
          <a href="#sellers">For sellers</a>
          <a href="#buyers">For buyers</a>
          <Link href="/demo">Seller &amp; agent guide</Link>
        </nav>
        <Link className={styles.signIn} href="/signin">Sign in <span aria-hidden="true">↗</span></Link>
      </header>

      <div className={styles.frame}>
        <section className={styles.intro}>
          <h1>What would make<br /><em>you move?</em></h1>
          <p>A buyer on your terms. A home before it’s listed. A new future for your land.</p>
        </section>
        <div className={styles.pair}>
          <section className={styles.panel} id="sellers" aria-labelledby="seller-heading">
            <Image fill priority sizes="(max-width: 700px) 100vw, 50vw" src="/assets/images/blog/blog_img_14.jpg" alt="Two people discussing their plans together at a laptop" />
            <span className={styles.role}>For sellers</span>
            <div className={styles.panelBody}>
              <h2 id="seller-heading">Sell on<br /><em>your terms.</em></h2>
              <p>List with an agent, consider a direct offer or explore what your land could become.</p>
              <SellerOptions />
            </div>
          </section>
          <section className={styles.panel} id="buyers" aria-labelledby="buyer-heading">
            <Image fill priority sizes="(max-width: 700px) 100vw, 50vw" src="/assets/images/media/img_43.jpg" alt="A couple receiving the keys to their home" />
            <span className={styles.role}>For buyers</span>
            <div className={styles.panelBody}>
              <h2 id="buyer-heading">Find a home<br /><em>before the sign.</em></h2>
              <p>Define the place, price and timing that would bring you to the table.</p>
              <BuyingBrief />
            </div>
          </section>
        </div>

      </div>
      <footer className={styles.footer}>
        <SettledLogo width={95} height={36} />
        <Link href="/demo">Seller &amp; agent guide <span aria-hidden="true">↗</span></Link>
      </footer>
    </main>
  );
}
