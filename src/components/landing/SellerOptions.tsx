"use client";

import Link from "next/link";
import { useRef } from "react";
import styles from "./Marketplace.module.scss";

const saleOptions = [
  {
    title: "Standard sale",
    description: "Choose a local agent, prepare your home and list it for private sale or auction.",
  },
  {
    title: "Standing offer",
    description: "Decide what price and settlement date would make a direct offer worth considering before you list.",
  },
  {
    title: "Linked sale and purchase",
    description: "Set out what you need from your sale and your next home so your agent can coordinate both moves.",
  },
  {
    title: "Land subdivision",
    description: "Explore whether you could keep your home and sell a separate lot. A local planner can assess access, services and approvals.",
  },
  {
    title: "Joint venture",
    description: "Explore contributing your land to a development in return for cash, a share of the proceeds or a completed home.",
  },
];

export default function SellerOptions() {
  const dialog = useRef<HTMLDialogElement>(null);

  return (
    <>
      <button type="button" className={styles.button} aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        Explore my options <span aria-hidden="true">↗</span>
      </button>
      <dialog ref={dialog} className={styles.dialog} aria-labelledby="seller-options-title">
        <button type="button" className={styles.close} aria-label="Close selling options" onClick={() => dialog.current?.close()}>×</button>
        <h2 id="seller-options-title">My selling options</h2>
        <p>Take your home to market or explore what else your property could offer.</p>
        <div className={styles.choices}>
          {saleOptions.map(({ title, description }, index) => (
            <details key={title} open={index === 0}>
              <summary>{title}<i aria-hidden="true" /></summary>
              <p>{description}</p>
              {index === 0 && <Link href="/sell" className={styles.saleLink}>Plan my standard sale <span aria-hidden="true">↗</span></Link>}
            </details>
          ))}
        </div>
      </dialog>
    </>
  );
}
