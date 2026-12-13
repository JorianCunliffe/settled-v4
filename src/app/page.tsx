import Image from "next/image";
import Link from "next/link";
import SettledLogo from "@/components/common/SettledLogo";
import BuyingBrief from "@/components/landing/BuyingBrief";
import styles from "@/components/landing/Marketplace.module.scss";

export const metadata = {
  title: "Settled | What would make you move?",
  description: "Explore a sale, a linked move or a land partnership. Define the home you would buy and the terms that would make you sell.",
};

const opportunities = [
  {
    name: "A standing offer",
    intro: "Know your number before you list.",
    detail: "Compare what a buyer would pay, when they could settle and what you would keep after costs. Start by setting the price and timing that would make a written offer worth considering.",
  },
  {
    name: "A linked move",
    intro: "Find the home that unlocks your sale.",
    detail: "If you would sell once you find somewhere to go, write down both sides of the move. Give your agent your buying brief alongside the price and settlement window you need for your current home.",
  },
  {
    name: "A land partnership",
    intro: "Keep a stake in what comes next.",
    detail: "Explore selling part of your block, subdividing with a neighbour or partnering with a developer in return for cash or a completed home. Start with a planning and feasibility assessment for your site.",
  },
];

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
            <Image fill priority sizes="(max-width: 700px) 100vw, 50vw" src="/assets/images/media/img_26.jpg" alt="Sunlit timber home opening onto a terraced garden" />
            <span className={styles.role}>For sellers</span>
            <div className={styles.panelBody}>
              <h2 id="seller-heading">Sell on<br /><em>your terms.</em></h2>
              <p>Explore an offer, line up your next home or unlock the value of your block.</p>
              <a className={styles.button} href="#sale-options">Explore my options <span aria-hidden="true">↘</span></a>
            </div>
          </section>
          <section className={styles.panel} id="buyers" aria-labelledby="buyer-heading">
            <Image fill priority sizes="(max-width: 700px) 100vw, 50vw" src="/assets/images/listing/img_60.jpg" alt="Open-plan living room with floor-to-ceiling windows looking onto trees" />
            <span className={styles.role}>For buyers</span>
            <div className={styles.panelBody}>
              <h2 id="buyer-heading">Find a home<br /><em>before the sign.</em></h2>
              <p>Define the place, price and timing that would bring you to the table.</p>
              <BuyingBrief />
            </div>
          </section>
        </div>

        <section className={styles.options} id="sale-options" aria-labelledby="options-heading">
          <div>
            <h2 id="options-heading">More ways<br /><em>to move.</em></h2>
            <Link className={styles.textLink} href="/sell">Open the seller portal <span aria-hidden="true">↗</span></Link>
          </div>
          <div className={styles.choices}>
            {opportunities.map(({ name, intro, detail }) => (
              <details key={name}>
                <summary><span>{name}</span><i aria-hidden="true" /></summary>
                <h3>{intro}</h3><p>{detail}</p>
              </details>
            ))}
          </div>
        </section>
      </div>
      <footer className={styles.footer}>
        <SettledLogo width={95} height={36} />
        <Link href="/demo">Seller &amp; agent guide <span aria-hidden="true">↗</span></Link>
      </footer>
    </main>
  );
}
