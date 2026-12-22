"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { request, type M } from "./client";
import { sampleJourney } from "@/lib/seller-journey";
import styles from "./Services.module.scss";

export default function SaleProgress({ journeyId }: { journeyId: string }) {
  const [services, setServices] = useState<M["JourneyServices"]>();
  useEffect(() => {
    if (journeyId !== sampleJourney.id) return;
    let current = true;
    const load = () =>
      void request<M["JourneyServices"]>("/journeys/" + journeyId + "/services")
        .then((value) => {
          if (current) setServices(value);
        })
        .catch(() => {
          if (current) setServices(undefined);
        });
    load();
    window.addEventListener("focus", load);
    return () => {
      current = false;
      window.removeEventListener("focus", load);
    };
  }, [journeyId]);
  if (
    !services ||
    !(
      services.signatures.length ||
      services.checks.length ||
      services.trackers.length
    )
  )
    return null;
  const sig = services.signatures[0];
  const latest = services.trackers[0]?.latest;
  return (
    <div className={styles.progress}>
      <strong>Test activity</strong>
      {sig && (
        <Link href="/services">
          {sig.order.purpose.replaceAll("_", " ")} ·{" "}
          {sig.status.replaceAll("_", " ")}
        </Link>
      )}
      {services.checks[0] && (
        <Link href="/services?stage=identity">
          Identity · {services.checks[0].status.replaceAll("_", " ")}
        </Link>
      )}
      {latest && (
        <Link href="/services?stage=settlement">
          Settlement · {latest.kind}{" "}
          {latest.scheduledAt &&
            new Date(latest.scheduledAt).toLocaleDateString("en-AU")}
        </Link>
      )}
    </div>
  );
}
