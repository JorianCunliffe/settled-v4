"use client";

import { useRef, useState } from "react";
import styles from "./investors.module.scss";

const film = "/videos/investors/settled-investor-briefing";
const chapters = [
  { start: 0, title: "Organisations, sellers and agents" },
  { start: 30.958, title: "Alex’s sale in Brisbane" },
  { start: 77.292, title: "Suppliers and listing approvals" },
  { start: 146.667, title: "Offers through to settlement" },
  { start: 197.917, title: "The four dashboards" },
  { start: 261.292, title: "Permissions and scaling" },
  { start: 284.125, title: "Revenue per sale" },
  { start: 324.917, title: "From 30 sales to a $200m target" },
];

function timestamp(seconds: number) {
  const total = Math.round(seconds);
  return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
}

export default function Briefing() {
  const video = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  const [active, setActive] = useState(0);
  const [failed, setFailed] = useState(false);

  function play(start: number) {
    const player = video.current;
    if (!player) return;
    player.currentTime = start;
    player.play().catch(error => {
      if (error.name !== "AbortError") setFailed(true);
    });
    player.scrollIntoView({ block: "nearest" });
  }

  return (
    <div className={styles.layout}>
      <div className={styles.screen}>
        <video ref={video} aria-label="Settled investor briefing" controls playsInline
          poster="/videos/investors/preview.jpg" preload="metadata" src={film + ".mp4"}
          onPlay={() => { setStarted(true); setFailed(false); }}
          onError={() => setFailed(true)}
          onTimeUpdate={event => {
            const time = event.currentTarget.currentTime;
            setActive(chapters.reduce((index, item, i) => time >= item.start ? i : index, 0));
          }}>
          <track kind="captions" src={film + ".vtt"} srcLang="en" label="English" />
        </video>
        {!started && !failed && (
          <button className={styles.cover} onClick={() => play(0)} aria-label="Play investor briefing">
            <span className={styles.play}>
              <svg viewBox="0 0 24 24" width="36" height="36" fill="currentColor" aria-hidden="true">
                <path d="M6 3.8a1 1 0 0 1 1.5-.87l14 8.2a1 1 0 0 1 0 1.74l-14 8.2A1 1 0 0 1 6 20.2z" />
              </svg>
            </span>
            <span className={styles.info}>6:56 &nbsp; · &nbsp; English captions</span>
          </button>
        )}
      </div>
      <section className={styles.chapters} aria-label="Chapters">
        <h2>Chapters</h2>
        {chapters.map(({ start, title }, index) => (
          <button key={start} onClick={() => play(start)} aria-current={started && active === index ? "time" : undefined}>
            <span>{timestamp(start)}</span>{title}
          </button>
        ))}
      </section>
      <div className={styles.downloads}>
        {failed && <p role="alert">Playback was interrupted. Try the video controls or download a copy below.</p>}
        <h2>Download</h2>
        <a href={film + ".mp4"} download>Full HD · 54 MB</a>
        <a href={film + "-compact.mp4"} download>Compact · 13 MB</a>
        <a href={film + ".vtt"} download>Captions · VTT</a>
      </div>
    </div>
  );
}
