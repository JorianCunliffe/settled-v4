"use client";

import { useId, useRef, useState } from "react";
import styles from "./Explainer.module.scss";

type Audience = "buyer" | "seller";

const films = {
  buyer: {
    title: "Tell your agent what fits",
    poster: "/assets/images/media/img_43.jpg",
    transcript: "Start with suburbs, streets or a school catchment. Name the things you won’t compromise on and set a budget in Australian dollars. If you need to sell first, include the sale or settlement date your purchase depends on. Fill in your private buying brief, download your copy and share it with the agent you choose.",
  },
  seller: {
    title: "Know your next step",
    poster: "/assets/images/blog/blog_img_14.jpg",
    transcript: "Start with a standard sale. Compare local agents and choose who represents you. Follow the tasks you and your agent own, from preparation and launch to offers and settlement. Buying and selling together? Tell your agent what has to settle first. For a standing offer, set the price and timing you would consider. You can also explore subdividing with a planner or contributing land to a joint venture with a developer. Open your selling options to choose a path.",
  },
};

export default function Explainer({ audience, onPhoto = false }: { audience: Audience; onPhoto?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [playing, setPlaying] = useState(false);
  const titleId = useId();
  const film = films[audience];

  return (
    <>
      <button type="button" className={onPhoto ? styles.photoButton : styles.button}
        aria-haspopup="dialog" onClick={() => { dialog.current?.showModal(); setPlaying(true); }}>
        <span aria-hidden="true">▶</span> Watch {audience} film
      </button>
      <dialog ref={dialog} className={styles.modal} aria-labelledby={titleId} onClose={() => setPlaying(false)}>
        {playing && <>
          <header>
            <h2 id={titleId}>{film.title}</h2>
            <button type="button" aria-label="Close video" onClick={() => dialog.current?.close()}>×</button>
          </header>
          <video controls playsInline autoPlay preload="none" poster={film.poster} aria-label={film.title}>
            <source src={`/videos/${audience}-explainer.mp4`} type="video/mp4" />
            <a href={`/videos/${audience}-explainer.mp4`}>Download the {audience} film</a>
          </video>
          <details>
            <summary>Read the video summary</summary>
            <p>{film.transcript}</p>
          </details>
        </>}
      </dialog>
    </>
  );
}
