"use client";

import { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import styles from "./investors.module.scss";

const film = "/videos/investors/settled-investor-briefing";
const compact = film + "-compact.mp4";
const playlist = "/videos/investors/stream/index.m3u8";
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
  const [waiting, setWaiting] = useState(false);
  const pendingSeek = useRef<number | null>(null);
  const requested = useRef(false);

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    let stream: Hls | undefined;
    let usingCompact = false;

    function fallback() {
      if (!player) return;
      if (usingCompact) {
        setFailed(true);
        return;
      }
      usingCompact = true;
      const resume = requested.current;
      if (player.currentTime > 0) pendingSeek.current = player.currentTime;
      stream?.destroy();
      stream = undefined;
      player.src = compact;
      if (resume) player.play().catch(error => {
        if (error.name !== "AbortError") setFailed(true);
      });
    }

    player.addEventListener("error", fallback);
    if (player.canPlayType("application/vnd.apple.mpegurl")) {
      player.src = playlist;
    } else if (Hls.isSupported()) {
      stream = new Hls({ maxBufferLength: 12, maxMaxBufferLength: 20, backBufferLength: 20 });
      stream.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) fallback();
      });
      stream.loadSource(playlist);
      stream.attachMedia(player);
    } else {
      fallback();
    }
    return () => {
      player.removeEventListener("error", fallback);
      stream?.destroy();
    };
  }, []);

  function play(start: number) {
    const player = video.current;
    if (!player) return;
    requested.current = true;
    if (player.readyState === 0) pendingSeek.current = start || null;
    else if (start !== player.currentTime) player.currentTime = start;
    player.play().catch(error => {
      if (error.name !== "AbortError") setFailed(true);
    });
    player.scrollIntoView({ block: "nearest" });
  }

  return (
    <div className={styles.layout}>
      <div className={styles.screen}>
        <video ref={video} aria-label="Settled investor briefing" controls playsInline
          poster="/videos/investors/preview.jpg" preload="metadata"
          onLoadedMetadata={event => {
            if (pendingSeek.current !== null) {
              event.currentTarget.currentTime = pendingSeek.current;
              pendingSeek.current = null;
            }
          }}
          onPlay={() => { requested.current = true; setStarted(true); setFailed(false); }}
          onWaiting={() => setWaiting(true)}
          onPlaying={() => setWaiting(false)}
          onPause={event => {
            if (!event.currentTarget.error) requested.current = false;
            setWaiting(false);
          }}
          onTimeUpdate={event => {
            const time = event.currentTarget.currentTime;
            setActive(chapters.reduce((index, item, i) => time >= item.start ? i : index, 0));
          }}>
          <track kind="captions" src={film + ".vtt"} srcLang="en" label="English" />
        </video>
        {!started && !failed && (
          <a className={styles.cover} href={compact} role="button" onClick={event => {
            event.preventDefault();
            play(0);
          }} onKeyDown={event => {
            if (event.key === " ") { event.preventDefault(); play(0); }
          }} aria-label="Play investor briefing">
            <span className={styles.play}>
              <svg viewBox="0 0 24 24" width="36" height="36" fill="currentColor" aria-hidden="true">
                <path d="M6 3.8a1 1 0 0 1 1.5-.87l14 8.2a1 1 0 0 1 0 1.74l-14 8.2A1 1 0 0 1 6 20.2z" />
              </svg>
            </span>
            <span className={styles.info}>6:56 &nbsp; · &nbsp; English captions</span>
          </a>
        )}
        {started && waiting && !failed && <span className={styles.waiting} role="status">Loading video…</span>}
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
        {failed && <p role="alert">Playback was interrupted. Open the video directly or download a copy below.</p>}
        <section>
          <h2>Video</h2>
          <a href={compact} className={styles.direct}>Open video directly ↗</a>
          <a href={film + ".mp4"} download>Full HD · 54 MB</a>
          <a href={compact} download>Compact · 13 MB</a>
          <a href={film + ".vtt"} download>Captions · VTT</a>
        </section>
        <section>
          <h2>Download documents</h2>
          <a href="/investors/settled-capital-and-exit-model.xlsx" download>Capital and exit model · Excel</a>
          <a href="/investors/settled-founder-plan.docx" download>Founder plan · Word</a>
          <a href="/investors/settled-master-plan-and-decision-schedule.docx" download>Master plan and decision schedule · Word</a>
        </section>
      </div>
    </div>
  );
}
