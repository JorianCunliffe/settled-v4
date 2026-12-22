import Link from "next/link";
import SettledLogo from "@/components/common/SettledLogo";
import styles from "./Services.module.scss";
export function Shell({
  active,
  children,
}: {
  active: string;
  children: React.ReactNode;
}) {
  return (
    <main className={styles.page}>
      <header>
        <Link href="/" aria-label="Settled home">
          <SettledLogo priority width={112} height={44} />
        </Link>
        <nav>
          <Link
            href="/reports"
            aria-current={active === "reports" ? "page" : undefined}
          >
            Property reports
          </Link>
          <Link
            href="/services"
            aria-current={active === "services" ? "page" : undefined}
          >
            Sale services
          </Link>
          <Link href="/dashboard">Dashboard</Link>
          <Link href="/sell">Sale plan ↗</Link>
        </nav>
      </header>
      {children}
    </main>
  );
}
