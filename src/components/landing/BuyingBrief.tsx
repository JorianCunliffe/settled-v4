"use client";

import { useRef, useState, type FormEvent } from "react";
import styles from "./Marketplace.module.scss";

export default function BuyingBrief() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [downloaded, setDownloaded] = useState(false);

  function downloadBrief(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const fields = [
      ["Preferred locations", "locations"],
      ["Budget (AUD)", "budget"],
      ["What I am looking for", "priorities"],
      ["Timing and settlement", "timing"],
    ];
    const lines = fields.map(([label, name]) => label + ": " + (String(form.get(name) ?? "").trim() || "To be confirmed"));
    const file = new Blob([["My Settled buying brief", "", ...lines].join("\n")], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = "settled-buying-brief.txt";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setDownloaded(true);
  }

  return <>
    <button className={styles.button} onClick={() => { setDownloaded(false); dialog.current?.showModal(); }}>
      Build my buying brief <span aria-hidden="true">↗</span>
    </button>
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="brief-title">
      <button type="button" className={styles.close} aria-label="Close buying brief" onClick={() => dialog.current?.close()}>×</button>
      <h2 id="brief-title">My buying brief</h2>
      <p>Make a brief you can download and share with your agent. Your answers stay in this browser tab.</p>
      <form onSubmit={downloadBrief} onChange={() => setDownloaded(false)}>
        <label>Where would you move?<input name="locations" required placeholder="Suburbs, streets or school catchments" maxLength={250} /></label>
        <label>Budget in Australian dollars<input name="budget" placeholder="e.g. $900,000 to $1.1 million" maxLength={100} /></label>
        <label>What would make the home right?<textarea name="priorities" rows={2} placeholder="Space, access, land or the things you can’t compromise on" maxLength={1200} /></label>
        <label>When could you move?<input name="timing" placeholder="e.g. After selling my current home" maxLength={200} /></label>
        <button className={styles.download} type="submit">Download my brief <span aria-hidden="true">↓</span></button>
        <output aria-live="polite">{downloaded ? "Your buying brief is ready in your downloads." : ""}</output>
      </form>
    </dialog>
  </>;
}
