import Link from "next/link";
import SettledLogo from "@/components/common/SettledLogo";
import Briefing from "./Briefing";
import styles from "./investors.module.scss";

const title = "Investor briefing | Settled";
const description = "Follow a home sale through Settled, explore the dashboards and see the assumptions behind our valuation target.";
const images = ["https://www.settled360.com/videos/investors/preview.jpg"];

export const metadata = {
  title,
  description,
  openGraph: { title, description, images, siteName: "Settled", type: "website", url: "https://www.settled360.com/investors" },
  twitter: { title, description, images, card: "summary_large_image" },
  robots: { index: false, follow: false },
};

export default function InvestorsPage() {
  return (
    <main className={styles.page}>
      <div className={styles.frame}>
        <header className={styles.header}>
          <Link href="/" aria-label="Settled home"><SettledLogo width={114} height={43} priority /></Link>
          <Link href="/">Visit Settled <span aria-hidden="true">↗</span></Link>
        </header>
        <h1>Investor <em>briefing</em></h1>
        <Briefing />
        <p className={styles.note}>
          This walkthrough uses a demonstration sale in Brisbane. The financial assumptions are illustrative.
          A$200 million is a long-term valuation target.
        </p>
      </div>
    </main>
  );
}
