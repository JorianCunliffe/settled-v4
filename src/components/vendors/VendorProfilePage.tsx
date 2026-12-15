"use client";

import SettledLogo from "@/components/common/SettledLogo";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { type FormEvent, useState } from "react";
import styles from "./VendorProfilePage.module.scss";
import type { AssociatedService, ServiceVendor } from "@/lib/seller-journey";

interface VendorProfilePageProps {
  vendor: ServiceVendor;
  service: AssociatedService;
  stageLabel: string;
}

export default function VendorProfilePage({ vendor, service, stageLabel }: VendorProfilePageProps) {
  const role = useSearchParams().get("role");
  const back = role === "agent" || role === "coordinator" ? `/sell?role=${role}` : "/sell";
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");
  const [previewing, setPreviewing] = useState(false);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();

    if (!name.trim() || !phone.trim()) {
      return;
    }

    setPreviewing(true);
  };

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <header className={styles.topBar}>
          <Link href={back}>
            <SettledLogo priority width={140} height={70} />
          </Link>
          <Link className={styles.backLink} href={back}>
            ‹ Back to your sale
          </Link>
        </header>

        <section className={styles.card}>
          <div className={styles.badges}>
            <span className={styles.badge}>{service.category}</span>
            <span className={styles.badge}>{stageLabel} step</span>
          </div>
          <div className={styles.titleRow}>
            <h1>{vendor.name}</h1>
            <span className={styles.rating}>{vendor.rating.toFixed(1)} ★</span>
          </div>
          <p className={styles.blurb}>{vendor.blurb}</p>
          <div className={styles.serviceBox}>
            <strong>{service.name}</strong>
            <p>{service.description}</p>
            <span className={styles.cost}>{service.typicalCost}</span>
          </div>
          <p className={styles.comingSoon}>
            Full vendor profiles — availability, service areas, reviews, and instant quotes — are
            coming soon through the Settled partner network.
          </p>
        </section>

        <section className={styles.card}>
          <h2>Prepare a quote request</h2>
          {previewing ? (
            <div className={styles.thanks}>
              {name.trim()} &middot; {phone.trim()}<br />
              Please send me a quote for {service.name} from {vendor.name}. {message.trim()}
              <br />Copy this draft to share with your agent or concierge.
              <div><button className={styles.submit} type="button" onClick={() => setPreviewing(false)}>Edit draft</button></div>
            </div>
          ) : (
            <form className={styles.form} onSubmit={handleSubmit}>
              <p>This demo prepares a draft. Only you can see it.</p>
              <label className={styles.field}>
                <span>Your name</span>
                <input required value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label className={styles.field}>
                <span>Phone or email</span>
                <input required value={phone} onChange={(e) => setPhone(e.target.value)} />
              </label>
              <label className={styles.field}>
                <span>What do you need? (optional)</span>
                <textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
              </label>
              <button className={styles.submit} type="submit">
                Preview draft
              </button>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
