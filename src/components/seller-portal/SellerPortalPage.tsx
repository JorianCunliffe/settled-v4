"use client";

import { SellerEditor, RatingList } from "@/components/campaigns/SellerRatings";
import { usePlanFeedback } from "./usePlanFeedback";
import { reached, finalPrompt, averageRating } from "@/lib/campaigns/ratings";
import Explainer from "@/components/landing/Explainer";
import SaleProgress from "@/components/integrations/SaleProgress";
import SettledLogo from "@/components/common/SettledLogo";
import Link from "next/link";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import styles from "./SellerPortalPage.module.scss";
import {
  actorLabels,
  cloneSampleJourney,
  getAppointedAgent,
  getAvailableTransitions,
  getForwardTransition,
  getRecommendedCandidate,
  isLocalToProperty,
  getVendorUrl,
  formatVideoDuration,
  getStepVideoAssets,
  helpGuidePlaceholderUrl,
  isForwardTransition,
  journeyStates,
  stateMeta,
  type JourneyPersistence,
  type JourneyActor,
  type JourneyState,
  type SellerJourney,
  type StageMeta,
} from "@/lib/seller-journey";
import { demoSellerId, type SessionUser } from "@/lib/session";

const actors: { value: JourneyActor; label: string }[] = [
  { value: "seller", label: "Seller" },
  { value: "agent", label: "Agent" },
  { value: "coordinator", label: "Concierge" },
];

const roleSwitcherEnabled = process.env.NEXT_PUBLIC_ROLE_SWITCHER !== "false";

function isJourneyActor(value: string | null): value is JourneyActor {
  return actors.some((item) => item.value === value);
}

const timelineFormatter = new Intl.DateTimeFormat("en-AU", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Australia/Brisbane",
});

function formatTimelineAt(value: string) {
  return timelineFormatter.format(new Date(value));
}

async function requestTransition(
  journeyId: string,
  actor: JourneyActor,
  to: JourneyState,
  agentId?: string,
): Promise<{ journey: SellerJourney; persistence: JourneyPersistence }> {
  const response = await fetch("/api/seller-journey", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      journeyId,
      actor,
      to,
      agentId,
    }),
  });

  if (!response.ok) {
    const payload = (await response.json()) as { message?: string };
    throw new Error(payload.message ?? "Transition failed.");
  }

  return (await response.json()) as {
    journey: SellerJourney;
    persistence: JourneyPersistence;
  };
}

async function loadJourney(): Promise<{
  journey: SellerJourney;
  persistence: JourneyPersistence;
}> {
  const response = await fetch("/api/seller-journey", {
    method: "GET",
    cache: "no-store",
  });

  if (!response.ok) {
    const payload = (await response.json()) as { message?: string };
    throw new Error(payload.message ?? "Unable to load seller journey.");
  }

  return (await response.json()) as {
    journey: SellerJourney;
    persistence: JourneyPersistence;
  };
}

async function loadStageContent(): Promise<Record<JourneyState, StageMeta>> {
  const response = await fetch("/api/stage-content", {
    method: "GET",
    cache: "no-store",
  });

  if (!response.ok) {
    const payload = (await response.json()) as { message?: string };
    throw new Error(payload.message ?? "Unable to load stage content.");
  }

  const payload = (await response.json()) as { content: Record<JourneyState, StageMeta> };
  return payload.content;
}

function getPriceFromTarget(targetPrice: string) {
  const match = targetPrice.replace(/,/g, "").match(/\d+(?:\.\d+)?/);

  if (!match) {
    return 1000000;
  }

  const value = Number(match[0]);
  return targetPrice.toLowerCase().includes("m") ? Math.round(value * 1000000) : value;
}

function Disclosure({
  title,
  subtitle,
  children,
  defaultOpen = false,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className={styles.disclosure}>
      <button
        aria-expanded={open}
        className={styles.disclosureTrigger}
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <span>
          <strong>{title}</strong>
          {subtitle ? <span className={styles.disclosureSubtitle}>{subtitle}</span> : null}
        </span>
        <span className={styles.disclosureIcon}>{open ? "−" : "+"}</span>
      </button>
      {open ? <div className={styles.disclosurePanel}>{children}</div> : null}
    </div>
  );
}

function TaskOwner({ actor, owner }: { actor: JourneyActor; owner: JourneyActor }) {
  return (
    <p className={styles.taskOwner}>
      {owner === actor ? <span className={styles.yourTask}>Your task</span> : actorLabels[owner]}
    </p>
  );
}

interface ChatMessage {
  id: string;
  from: "assistant" | "user";
  text: string;
}

const initialChatMessages: ChatMessage[] = [
  {
    id: "welcome",
    from: "assistant",
    text: "Hi, I'm the Settled Assistant. I'm always here if the video or guide for your step doesn't answer your question. Full AI-powered answers are coming soon.",
  },
];

function ChatBot() {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>(initialChatMessages);
  const [draft, setDraft] = useState("");

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();

    const text = draft.trim();
    if (!text) {
      return;
    }

    setMessages((current) => [
      ...current,
      { id: `user-${Date.now()}`, from: "user", text },
      {
        id: `assistant-${Date.now()}`,
        from: "assistant",
        text: "Thanks for the message! Live AI answers aren't wired up yet — in the meantime, check the video and guide for this step or ask your agent directly.",
      },
    ]);
    setDraft("");
  };

  return (
    <div className={styles.chatWidget}>
      {isOpen ? (
        <div className={styles.chatPanel}>
          <div className={styles.chatHeader}>
            <strong>Settled Assistant</strong>
            <button
              aria-label="Close chat"
              className={styles.chatClose}
              onClick={() => setIsOpen(false)}
              type="button"
            >
              ×
            </button>
          </div>
          <div className={styles.chatMessages}>
            {messages.map((message) => (
              <div
                className={`${styles.chatMessage} ${
                  message.from === "user" ? styles.chatMessageUser : styles.chatMessageAssistant
                }`}
                key={message.id}
              >
                {message.text}
              </div>
            ))}
          </div>
          <form className={styles.chatForm} onSubmit={handleSubmit}>
            <input
              className={styles.chatInput}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Ask a question..."
              type="text"
              value={draft}
            />
            <button className={styles.chatSend} type="submit">
              Send
            </button>
          </form>
        </div>
      ) : null}

      <button
        className={styles.chatToggle}
        onClick={() => setIsOpen((value) => !value)}
        type="button"
      >
        {isOpen ? "Close chat" : "Need help? Chat"}
      </button>
    </div>
  );
}

export default function SellerPortalPage() {
  const [journey, setJourney] = useState<SellerJourney>(cloneSampleJourney);
  const [persistence, setPersistence] = useState<JourneyPersistence>("memory");
  const [actor, setActor] = useState<JourneyActor>("seller");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [savingTask, setSavingTask] = useState<string | null>(null);
  const [isCreatingListing, setIsCreatingListing] = useState(false);
  const [createdListingUrl, setCreatedListingUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploadingDoc, setUploadingDoc] = useState<string | null>(null);
  const [docErrors, setDocErrors] = useState<Record<string, string>>({});
  const [viewState, setViewState] = useState<JourneyState>(journey.currentState);
  const [stageContent, setStageContent] = useState<Record<JourneyState, StageMeta>>(stateMeta);
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
  const [isDemo, setIsDemo] = useState<boolean | null>(null);
  const [confirmingAgentId, setConfirmingAgentId] = useState<string | null>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);

  // Opening a confirmation grows the card; on a phone that can push Confirm below the fold.
  useEffect(() => {
    if (!confirmingAgentId) {
      return;
    }

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    confirmButtonRef.current?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "nearest",
    });
  }, [confirmingAgentId]);

  const actions = getAvailableTransitions(journey.currentState, actor);
  const forwardActions = actions.filter((option) => isForwardTransition(journey.currentState, option));
  const otherActions = actions.filter((option) => !isForwardTransition(journey.currentState, option));
  // Who moves the sale on from here — shown to everyone else as "Waiting on…".
  const nextMove = getForwardTransition(journey.currentState);
  // Appointing is a choice between candidates, not a single button.
  const isChoosingAgent = forwardActions.some((option) => option.to === "agent_appointed");
  const appointedAgent = getAppointedAgent(journey);
  const canSwitch = isDemo || roleSwitcherEnabled;
  // Exactly one control per render is the recommended next step: the agent choice, the
  // viewer's own forward move, or switching to whoever is up next.
  const hasRecommendation = isChoosingAgent || forwardActions.length > 0 || Boolean(nextMove && canSwitch);
  const plan = usePlanFeedback(journey, actor, !!sessionUser && !isLoading);
  const scoredJourney = {
    ...journey,
    agentCandidates: journey.agentCandidates.map(candidate => {
      const score = averageRating((plan.data?.publicRatings || []).filter(r => r.agentId === candidate.id));
      return score ? { ...candidate, rating: Number(score) } : candidate;
    }),
  };
  const recommendedCandidate = getRecommendedCandidate(scoredJourney);
  const candidateOrder = recommendedCandidate
    ? [recommendedCandidate, ...scoredJourney.agentCandidates.filter((c) => c.id !== recommendedCandidate.id)]
    : scoredJourney.agentCandidates;
  const topRating = Math.max(...scoredJourney.agentCandidates.map((candidate) => candidate.rating));
  const recommendedReason = recommendedCandidate
    ? [
        isLocalToProperty(journey, recommendedCandidate) ? `local to ${recommendedCandidate.suburb}` : null,
        recommendedCandidate.rating === topRating ? "top rated" : null,
      ]
        .filter(Boolean)
        .join(", ")
    : "";
  const totalStages = journeyStates.length;
  const currentIndex = journeyStates.indexOf(journey.currentState);

  const viewIndex = journeyStates.indexOf(viewState);
  const viewMeta = stageContent[viewState];
  const isViewingCurrent = viewState === journey.currentState;
  const canViewPrevious = viewIndex > 0;
  const canViewNext = viewIndex < totalStages - 1;
  const showAgentNotes = actor === "agent";
  const needsReview = journey.currentState === "settled" && !plan.data?.finalSubmitted;
  const busy = plan.busy || isSubmitting || isCreatingListing || Boolean(uploadingDoc || savingTask);
  const { helpVideo } = viewMeta;
  const videoAssets = getStepVideoAssets(viewState, helpVideo.url);
  const stepVideoRef = useRef<HTMLVideoElement>(null);

  // Release pending media requests on step changes. A paused, detached video
  // can otherwise keep a connection busy and delay later caption tracks.
  useEffect(() => {
    const player = stepVideoRef.current;
    return () => {
      if (player && !player.isConnected) {
        player.removeAttribute("src");
        player.load();
      }
    };
  }, [viewState, helpVideo.url, isLoading]);

  const useChecklist = viewMeta.helpGuide.url === helpGuidePlaceholderUrl;

  // Done-state lives on the journey; the task list itself comes from configurable stage content.
  const doneByTask = new Map(
    journey.checklist.map((item) => [`${item.state ?? journey.currentState}:${item.title}`, item.done]),
  );
  // Moving past a step completes it; only the current step reads done-state
  // from the journey. This also holds when a task is renamed in the editor.
  const isTaskDone = (state: JourneyState, title: string) => {
    const stateIndex = journeyStates.indexOf(state);

    if (stateIndex !== currentIndex) {
      return stateIndex < currentIndex;
    }

    return doneByTask.get(`${state}:${title}`) ?? false;
  };
  const viewChecklist = viewMeta.checklist.map((item) => ({
    ...item,
    done: isTaskDone(viewState, item.title),
  }));
  const viewDoneCount = viewChecklist.filter((item) => item.done).length;
  const totalTasks = journeyStates.reduce(
    (sum, state) => sum + stageContent[state].checklist.length,
    0,
  );

  useEffect(() => {
    setViewState(journey.currentState);
  }, [journey.currentState]);

  useEffect(() => {
    let isMounted = true;

    const hydrate = async () => {
      try {
        const payload = await loadJourney();

        if (!isMounted) {
          return;
        }

        setJourney(payload.journey);
        setPersistence(payload.persistence);
      } catch (nextError) {
        if (!isMounted) {
          return;
        }

        const message =
          nextError instanceof Error ? nextError.message : "Unable to load seller journey.";
        setError(message);
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    };

    const hydrateContent = async () => {
      try {
        const content = await loadStageContent();

        if (isMounted) {
          setStageContent(content);
        }
      } catch {
        // Bundled defaults stay in place if the content API is unavailable.
      }
    };

    const hydrateSession = async () => {
      try {
        const response = await fetch("/api/auth/session", { cache: "no-store" });
        const payload = (await response.json()) as { user: SessionUser | null; demo: boolean };

        if (isMounted) {
          setSessionUser(payload.user);
          setIsDemo(payload.demo);

          // Demo mode always honours ?role= so each side of the demo opens correctly.
          const requestedRole =
            roleSwitcherEnabled || payload.demo
              ? new URLSearchParams(window.location.search).get("role")
              : null;

          // During development the URL/role switcher can override the signed-in
          // account perspective. Set NEXT_PUBLIC_ROLE_SWITCHER=false to restore
          // production-style role locking.
          if (isJourneyActor(requestedRole)) {
            setActor(requestedRole);
          } else if (!payload.demo && payload.user) {
            setActor(payload.user.role === "admin" ? "coordinator" : payload.user.role);
          }
        }
      } catch {
        // Treat session lookup failures as demo/anonymous.
      }
    };

    hydrate();
    hydrateContent();
    hydrateSession();

    return () => {
      isMounted = false;
    };
  }, []);

  const handleActorChange = (nextActor: JourneyActor) => {
    setActor(nextActor);
    setConfirmingAgentId(null);

    if (roleSwitcherEnabled || isDemo) {
      const url = new URL(window.location.href);
      url.searchParams.set("role", nextActor);
      window.history.replaceState({}, "", url.toString());
    }
  };

  const handleAction = async (to: JourneyState, agentId?: string) => {
    setIsSubmitting(true);
    setError(null);

    try {
      const payload = await requestTransition(journey.id, actor, to, agentId);
      setJourney(payload.journey);
      setPersistence(payload.persistence);
      setConfirmingAgentId(null);
    } catch (nextError) {
      const message =
        nextError instanceof Error ? nextError.message : "Transition failed.";
      setError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTask = async (title: string, done: boolean) => {
    setSavingTask(title);
    setError(null);
    try {
      const response = await fetch("/api/seller-journey", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ journeyId: journey.id, state: viewState, actor, title, done }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.message ?? "Unable to update task.");
      }
      setJourney(payload.journey);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to update task.");
    } finally {
      setSavingTask(null);
    }
  };

  const handleCreateListing = async () => {
    setIsCreatingListing(true);
    setError(null);

    try {
      const response = await fetch("/api/listings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          address: journey.propertyAddress,
          bathrooms: 2,
          bedrooms: 3,
          category: "Houses",
          description: `Created from seller journey ${journey.id} for ${journey.sellerName}.`,
          garages: 1,
          listingType: "Sell",
          location: journey.propertyAddress.split(",").slice(-1)[0]?.trim() || journey.propertyAddress,
          price: getPriceFromTarget(journey.targetPrice),
          size: 220,
          title: journey.propertyAddress,
        }),
      });

      if (!response.ok) {
        const payload = (await response.json()) as { message?: string };
        throw new Error(payload.message ?? "Unable to create listing.");
      }

      const payload = (await response.json()) as { listing: { id: number } };
      setCreatedListingUrl(`/listing/${payload.listing.id}`);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "Unable to create listing.");
    } finally {
      setIsCreatingListing(false);
    }
  };

  const handleDocSelected = async (docLabel: string, file: File) => {
    const key = `${journey.currentState}:${docLabel}`;
    setUploadingDoc(key);
    setDocErrors((current) => ({ ...current, [key]: "" }));

    try {
      const body = new FormData();
      body.append("journeyId", journey.id);
      body.append("actor", actor);
      body.append("state", journey.currentState);
      body.append("label", docLabel);
      body.append("file", file);

      const response = await fetch("/api/seller-journey/documents", {
        method: "POST",
        body,
      });

      if (!response.ok) {
        const payload = (await response.json()) as { message?: string };
        throw new Error(payload.message ?? "Unable to upload document.");
      }

      const payload = (await response.json()) as {
        journey: SellerJourney;
        persistence: JourneyPersistence;
      };
      setJourney(payload.journey);
      setPersistence(payload.persistence);
    } catch (nextError) {
      const message = nextError instanceof Error ? nextError.message : "Unable to upload document.";
      setDocErrors((current) => ({ ...current, [key]: message }));
    } finally {
      setUploadingDoc(null);
    }
  };

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <header className={styles.topBar}>
          <div className={styles.topBarBrand}>
            <SettledLogo priority width={140} height={70} />
          </div>
          <div className={styles.topBarProperty}>
            <strong>{journey.propertyAddress}</strong>
            <span>
              {journey.targetPrice}
              {appointedAgent ? <> &middot; Agent: {appointedAgent.name}</> : null}
            </span>
          </div>
          <div className={styles.topBarActions}>
            {!isDemo ? (
              <div className={styles.accountChip}>
                <span>
                  <strong>{sessionUser?.name || sessionUser?.phone || "Signed in"}</strong>
                  {sessionUser?.organisationName ? (
                    <em>{sessionUser.organisationName}</em>
                  ) : sessionUser?.entitlement === "payment_required" ? (
                    <em>Subscription pending — $99/month</em>
                  ) : null}
                </span>
                <button
                  className={styles.signOutButton}
                  onClick={async () => {
                    await fetch("/api/auth/logout", { method: "POST" });
                    window.location.href = "/signin";
                  }}
                  type="button"
                >
                  Sign out
                </button>
              </div>
            ) : null}

            {roleSwitcherEnabled || isDemo ? (
              <div className={styles.actorTabs}>
                <span className={styles.demoChip}>{isDemo ? "Demo" : "Development"}</span>
                {actors.map((item) => (
                  <button
                    key={item.value}
                    aria-pressed={actor === item.value}
                    disabled={busy}
                    className={`${styles.actorTab} ${actor === item.value ? styles.actorTabActive : ""}`}
                    onClick={() => handleActorChange(item.value)}
                    type="button"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ) : null}

            {isDemo || (roleSwitcherEnabled && sessionUser) ? (
              <form action="/api/demo/start" method="post">
                <input name="role" type="hidden" value={actor} />
                <input name="action" type="hidden" value="reset-to-intake" />
                <button className={styles.restartButton} disabled={isLoading || busy} type="submit">
                  Reset journey to Step 1
                </button>
              </form>
            ) : null}

            {isDemo ? (
              <form action="/api/demo/start" method="post">
                <input name="role" type="hidden" value={actor} />
                <button className={styles.restartButton} type="submit">
                  Restart demo as {actorLabels[actor]}
                </button>
              </form>
            ) : null}
          </div>
        </header>
        <nav className={styles.serviceLinks} aria-label="Property services">
          <Link href="/dashboard">Campaign dashboard ↗</Link>
          <Link href="/reports">Property reports ↗</Link>
          <Link href="/services">Signatures &amp; approvals ↗</Link>
          <Link href="/services?stage=identity">Identity checks ↗</Link>
          <Link href="/services?stage=settlement">Settlement tracking ↗</Link>
        </nav>
        {sessionUser && <SaleProgress journeyId={journey.id} />}

        {isLoading ? (
          <p className={styles.loadingNote}>Loading your sale plan...</p>
        ) : (
          <>
            <section className={styles.statusHero} style={{ borderTopColor: viewMeta.accent }}>
              {/* Browsing, not progress: named after the neighbouring steps so it never
                  reads as the way to move the sale on. */}
              <div className={styles.statusNav}>
                {canViewPrevious ? (
                  <button
                    aria-label={`View previous step: ${stageContent[journeyStates[viewIndex - 1]].label}`}
                    className={styles.statusNavButton}
                    disabled={busy}
                    onClick={() => setViewState(journeyStates[viewIndex - 1])}
                    type="button"
                  >
                    ‹ <span className={styles.navLong}>{stageContent[journeyStates[viewIndex - 1]].label}</span>
                    <span className={styles.navShort}>Step {viewIndex}</span>
                  </button>
                ) : (
                  <span />
                )}
                <div className={styles.statusStageLabel}>
                  Step {viewIndex + 1} of {totalStages}
                </div>
                {canViewNext ? (
                  <button
                    aria-label={`View next step: ${stageContent[journeyStates[viewIndex + 1]].label}`}
                    className={`${styles.statusNavButton} ${styles.statusNavNext}`}
                    disabled={busy}
                    onClick={() => setViewState(journeyStates[viewIndex + 1])}
                    type="button"
                  >
                    <span className={styles.navLong}>{stageContent[journeyStates[viewIndex + 1]].label}</span>
                    <span className={styles.navShort}>Step {viewIndex + 2}</span> ›
                  </button>
                ) : (
                  <span />
                )}
              </div>
              <div className={styles.progressBar}>
                <div
                  className={styles.progressBarFill}
                  style={{
                    width: `${((viewIndex + 1) / totalStages) * 100}%`,
                    background: viewMeta.accent,
                  }}
                />
              </div>
              <h1>{viewMeta.label}</h1>
              <p className={styles.statusExplainer}>
                {actor === "coordinator"
                  ? viewMeta.summary
                  : (showAgentNotes && viewMeta.agentWhatHappensNow) || viewMeta.whatHappensNow}
              </p>

              {actor === "seller" && viewIndex === 0 && <Explainer audience="seller" />}

              {isViewingCurrent ? (
                <div className={styles.actions}>
                  {hasRecommendation ? (
                    <span className={styles.recommendedLabel}>Recommended next step</span>
                  ) : null}
                  {isChoosingAgent ? (
                    <div className={styles.agentChooser}>
                      <h2 className={styles.chooserHeading}>Choose your agent</h2>
                      {candidateOrder.map((candidate) => {
                        const firstName = candidate.name.split(" ")[0];
                        const isConfirming = confirmingAgentId === candidate.id;
                        const isRecommended = candidate.id === recommendedCandidate?.id;
                        // Once the client starts confirming someone, their own choice wins.
                        const highlightAppoint = isRecommended && !confirmingAgentId;

                        return (
                          <div
                            className={`${styles.candidateOption} ${isConfirming ? styles.candidateOptionConfirming : ""}`}
                            key={candidate.id}
                          >
                            <div className={styles.candidateInfo}>
                              <strong>{candidate.name}</strong>
                              <span>
                                {candidate.suburb} &middot; {candidate.specialty}
                              </span>
                              {isRecommended ? (
                                <span className={styles.recommendedBadge}>
                                  Recommended{recommendedReason ? ` · ${recommendedReason}` : ""}
                                </span>
                              ) : null}
                            </div>
                            <span className={styles.rating}>{candidate.rating.toFixed(1)}</span>
                            {plan.data?.publicRatings.some(r => r.agentId === candidate.id) && (
                              <RatingList rows={plan.data.publicRatings.filter(r => r.agentId === candidate.id)} />
                            )}
                            {isConfirming ? (
                              <div className={styles.confirmRow}>
                                <span>
                                  Appoint <strong>{candidate.name}</strong> to represent{" "}
                                  {journey.propertyAddress}?
                                </span>
                                <span className={styles.confirmButtons}>
                                  <button
                                    className={styles.cancelButton}
                                    disabled={busy}
                                    onClick={() => setConfirmingAgentId(null)}
                                    type="button"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    className={`${styles.appointButton} ${styles.recommended}`}
                                    data-recommended="true"
                                    disabled={busy}
                                    onClick={() => handleAction("agent_appointed", candidate.id)}
                                    ref={confirmButtonRef}
                                    type="button"
                                  >
                                    {isSubmitting ? "Appointing…" : `Confirm ${firstName}`}
                                  </button>
                                </span>
                              </div>
                            ) : (
                              <button
                                className={`${styles.appointButton} ${highlightAppoint ? styles.recommended : ""}`}
                                data-recommended={highlightAppoint ? "true" : undefined}
                                disabled={busy}
                                onClick={() => setConfirmingAgentId(candidate.id)}
                                type="button"
                              >
                                Appoint {firstName}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    forwardActions.map((action, index) => (
                      <button
                        key={`${actor}-${action.to}`}
                        className={`${styles.actionButton} ${index === 0 ? styles.recommended : ""}`}
                        data-recommended={index === 0 ? "true" : undefined}
                        disabled={busy}
                        onClick={() => handleAction(action.to)}
                        type="button"
                      >
                        <strong>{action.label}</strong>
                        <br />
                        {action.detail}
                      </button>
                    ))
                  )}

                  {forwardActions.length === 0 ? (
                    <div className={styles.waitingCard}>
                      {nextMove ? (
                        <>
                          <span>
                            <strong>Waiting on the {actorLabels[nextMove.actor].toLowerCase()}</strong>
                            {nextMove.detail}
                          </span>
                          {canSwitch ? (
                            <button
                              className={`${styles.waitingSwitch} ${styles.recommended}`}
                              data-recommended="true"
                              disabled={busy}
                              onClick={() => handleActorChange(nextMove.actor)}
                              type="button"
                            >
                              Switch to {actorLabels[nextMove.actor]} ›
                            </button>
                          ) : null}
                        </>
                      ) : (
                        <span>
                          <strong>{needsReview || viewDoneCount < viewChecklist.length ? "Settlement recorded" : "This sale is complete"}</strong>
                          {needsReview ? (actor === "seller" ? finalPrompt : "Waiting for the seller’s final review.") : "The activity history records each step of the sale."}
                        </span>
                      )}
                    </div>
                  ) : null}

                  {otherActions.map((action) => (
                    <button
                      key={`${actor}-${action.to}`}
                      className={styles.secondaryAction}
                      disabled={busy}
                      onClick={() => handleAction(action.to)}
                      type="button"
                    >
                      <strong>{action.label}</strong> — {action.detail}
                    </button>
                  ))}

                  {!createdListingUrl &&
                  (journey.currentState === "ready_for_listing" || journey.currentState === "live_on_portals") ? (
                    <button
                      className={styles.actionButton}
                      disabled={busy}
                      onClick={handleCreateListing}
                      type="button"
                    >
                      <strong>
                          {isCreatingListing ? "Creating listing..." : sessionUser?.id === demoSellerId ? "Create private listing preview" : "Create frontend listing"}
                      </strong>
                      <br />
                        {sessionUser?.id === demoSellerId ? "Only visible in this demo session." : "Generate a real public listing from this seller journey."}
                    </button>
                  ) : null}

                  {createdListingUrl ? (
                    <Link className={styles.actionButton} href={createdListingUrl}>
                      <strong>View created listing</strong>
                      <br />
                      {sessionUser?.id === demoSellerId ? "Open your private preview." : "Open the public listing detail page."}
                    </Link>
                  ) : null}
                </div>
              ) : (
                <div className={styles.previewNotice}>
                  <span>
                    You&apos;re previewing the <strong>{viewMeta.label}</strong> step. Actions and uploads
                    are only available on your current step.
                  </span>
                  <button
                    className={styles.previewReturn}
                    onClick={() => setViewState(journey.currentState)}
                    type="button"
                  >
                    Return to current step
                  </button>
                </div>
              )}

              {error ? <p className={styles.errorNote}>{error}</p> : null}
            </section>

            {plan.error && <p role="alert" className={styles.errorNote}>{plan.error}</p>}
            {actor === "seller" && plan.data?.feedback && reached(journey).includes(viewState) && (
              <section className={styles.panel}>
                <fieldset disabled={plan.busy} style={{border:0,padding:0,minWidth:0}}>
                  <SellerEditor key={viewState} journey={journey} initial={viewState} agent={appointedAgent?.name} send={plan.send} feedback={plan.data.feedback} />
                </fieldset>
              </section>
            )}
            {actor === "agent" && appointedAgent && plan.data && (
              <section className={styles.panel}><RatingList rows={plan.data.publicRatings.filter(r => r.agentId === appointedAgent.id)} /></section>
            )}
            {actor === "seller" && !sessionUser && isDemo && <p><Link href="/signin">Sign in to leave a rating or send Settled a private note</Link></p>}
            <section className={styles.panel}>
              <div className={styles.panelHeading}>
                <h2>Checklist for this step</h2>
                {viewChecklist.length > 0 ? (
                  <span className={styles.panelMeta} role="status">
                    {savingTask ? "Saving..." : `${viewDoneCount} of ${viewChecklist.length} done`}
                  </span>
                ) : null}
              </div>
              {viewChecklist.length > 0 ? (
                <div className={styles.checklist}>
                  {viewChecklist.map((item) => (
                    <div key={item.title} className={styles.checklistItem}>
                      {isViewingCurrent && item.owner === actor ? (
                        <input
                          type="checkbox"
                          className={styles.taskCheck}
                          aria-label={item.title}
                          checked={savingTask === item.title ? !item.done : item.done}
                          disabled={busy || (needsReview && !item.done && actor === "seller")}
                          onChange={(event) => handleTask(item.title, event.target.checked)}
                        />
                      ) : (
                        <span className={`${styles.dot} ${item.done ? styles.dotDone : ""}`}>
                          <span className="visually-hidden">{item.done ? "Done" : "Pending"}</span>
                        </span>
                      )}
                      <div>
                        <strong>{item.title}</strong>
                        <TaskOwner actor={actor} owner={item.owner} />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className={styles.panelSubtitle}>No tasks recorded for this step.</p>
              )}

              {viewMeta.documentsNeeded.length > 0 ? (
                <>
                  <h3 className={styles.subheading}>Documents to upload</h3>
                  <div className={styles.uploadList}>
                    {viewMeta.documentsNeeded.map((doc) => {
                      const key = `${viewState}:${doc}`;
                      const uploaded = journey.documents.find(
                        (document) => document.state === viewState && document.label === doc,
                      );
                      const isUploading = uploadingDoc === key;
                      const docError = docErrors[key];

                      return (
                        <div className={styles.uploadItem} key={doc}>
                          <div>
                            <strong>{doc}</strong>
                            {uploaded ? (
                              <span className={styles.uploadDone}>
                                Uploaded:{" "}
                                <a
                                  href={uploaded.url}
                                  download={uploaded.url.startsWith("data:") ? uploaded.fileName : undefined}
                                  rel="noreferrer"
                                  target="_blank"
                                >
                                  {uploaded.fileName}
                                </a>
                              </span>
                            ) : (
                              <span className={styles.uploadPending}>Not uploaded yet</span>
                            )}
                            {docError ? <span className={styles.uploadError}>{docError}</span> : null}
                          </div>
                          {isViewingCurrent && (
                            <label className={styles.uploadButton}>
                              {isUploading ? "Uploading..." : uploaded ? "Replace" : "Upload"}
                              <input
                                accept="application/pdf,image/*"
                                disabled={busy}
                                onChange={(event) => {
                                  const file = event.target.files?.[0];
                                  event.target.value = "";
                                  if (file) {
                                    void handleDocSelected(doc, file);
                                  }
                                }}
                                className="visually-hidden"
                                aria-label={doc}
                                type="file"
                              />
                            </label>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : null}

              <p className={styles.tipCallout}>
                <strong>Tip:</strong> {(showAgentNotes && viewMeta.agentHelpTip) || viewMeta.helpTip}
              </p>
            </section>

            <section className={styles.panel}>
              <h2>Help for this step</h2>
              <div className={styles.helpGrid}>
                <div className={styles.helpCard}>
                  <div className={styles.resourceMeta}>
                    <span className={styles.resourceType}>Video</span>
                    <span className={styles.resourceDuration}>
                      {formatVideoDuration(helpVideo.durationMinutes)}
                    </span>
                  </div>
                  <strong>{helpVideo.title}</strong>
                  {/* key remounts the player so the poster frame resets when the step changes */}
                  <video
                    aria-label={helpVideo.title}
                    className={styles.helpVideoPlayer}
                    controls
                    key={`${viewState}:${helpVideo.url}`}
                    playsInline
                    poster={videoAssets?.poster}
                    preload={videoAssets ? "none" : "metadata"}
                    ref={stepVideoRef}
                    src={helpVideo.url}
                  >
                    {videoAssets && (
                      <track kind="captions" label="English" srcLang="en" src={videoAssets.captions} />
                    )}
                  </video>
                  <p>{helpVideo.description}</p>
                  {showAgentNotes && helpVideo.agentNotes ? (
                    <p className={styles.agentNote}>
                      <strong>For agents:</strong> {helpVideo.agentNotes}
                    </p>
                  ) : null}
                </div>
                <div className={styles.helpCard}>
                  <div className={styles.resourceMeta}>
                    <span className={styles.resourceType}>Guide</span>
                  </div>
                  <strong>{viewMeta.helpGuide.title}</strong>
                  <p>{viewMeta.helpGuide.description}</p>
                  {useChecklist ? (
                    <details className={styles.stepGuide}>
                      <summary>Open step guide</summary>
                      <p>{viewMeta.summary}</p>
                      <ol>
                        {viewMeta.checklist.map((task) => (
                          <li key={task.title}><strong>{actorLabels[task.owner]}</strong> &middot; {task.title}</li>
                        ))}
                      </ol>
                      {viewMeta.documentsNeeded.length > 0 && (
                        <p>Documents to prepare &middot; {viewMeta.documentsNeeded.join(", ")}</p>
                      )}
                    </details>
                  ) : (
                    <a className={styles.guideLink} href={viewMeta.helpGuide.url} rel="noreferrer" target="_blank">
                      Open guide (PDF)
                    </a>
                  )}
                  {showAgentNotes && viewMeta.helpGuide.agentNotes ? (
                    <p className={styles.agentNote}>
                      <strong>For agents:</strong> {viewMeta.helpGuide.agentNotes}
                    </p>
                  ) : null}
                </div>
              </div>
            </section>

            <section className={styles.panel}>
              <h2>Services &amp; vendors for this step</h2>
              <p className={styles.panelSubtitle}>
                Agents: offer these when relevant. Sellers: ask your agent which vendor suits you.
              </p>
              {viewMeta.associatedServices.length > 0 ? (
                <div className={styles.serviceList}>
                  {viewMeta.associatedServices.map((service) => (
                    <div className={styles.serviceItem} key={service.id}>
                      <div className={styles.serviceTop}>
                        <strong>{service.name}</strong>
                        <span className={styles.serviceCategory}>{service.category}</span>
                      </div>
                      <p>{service.description}</p>
                      <span className={styles.serviceCost}>{service.typicalCost}</span>
                      <div className={styles.vendorList}>
                        {service.vendors.map((vendor) => (
                          <Link className={styles.vendorItem} href={getVendorUrl(vendor, actor)} key={vendor.id}>
                            <div>
                              <strong>{vendor.name}</strong>
                              <p>{vendor.blurb}</p>
                            </div>
                            <span className={styles.vendorAction}>
                              <span className={styles.rating}>{vendor.rating.toFixed(1)}</span>
                              View vendor ›
                            </span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className={styles.footerNote}>No services for this step.</p>
              )}
            </section>

            <section className={styles.stack}>
              <Disclosure title="Full journey map" subtitle={`${totalStages} stages`}>
                <div className={styles.stateRail}>
                  {journeyStates.map((state) => {
                    const meta = stageContent[state];
                    const isActive = state === journey.currentState;

                    return (
                      <div
                        key={state}
                        className={`${styles.stateCard} ${isActive ? styles.stateCardActive : ""}`}
                        style={{ borderLeftColor: meta.accent }}
                      >
                        <div className={styles.stateHeader}>
                          <strong>{meta.label}</strong>
                          {isActive ? <span className={styles.badge}>Current</span> : null}
                        </div>
                        <p>{meta.summary}</p>
                      </div>
                    );
                  })}
                </div>
              </Disclosure>

              <Disclosure title="Activity history" subtitle={`${journey.timeline.length} events`}>
                <div className={styles.timeline}>
                  {[...journey.timeline].reverse().map((entry) => (
                    <div key={`${entry.at}-${entry.to}`} className={styles.timelineItem}>
                      <span className={styles.timelineMeta}>
                        {formatTimelineAt(entry.at)} &middot; {actorLabels[entry.actor]}
                      </span>
                      <strong>{stageContent[entry.to].label}</strong>
                      <p>{entry.note}</p>
                    </div>
                  ))}
                </div>
              </Disclosure>

              {journey.agentCandidates.length > 0 ? (
                <Disclosure
                  title={appointedAgent ? "Agent shortlist" : "Recommended agents"}
                  subtitle={
                    appointedAgent
                      ? `${appointedAgent.name} appointed`
                      : `${journey.agentCandidates.length} candidates`
                  }
                >
                  <div className={styles.candidates}>
                    {scoredJourney.agentCandidates.map((candidate) => (
                      <div key={candidate.id} className={styles.candidate}>
                        <div className={styles.candidateTop}>
                          <div>
                            <h3>{candidate.name}</h3>
                            <p>
                              {candidate.suburb} &middot; {candidate.specialty}
                            </p>
                          </div>
                          {candidate.id === appointedAgent?.id ? (
                            <span className={styles.badge}>Appointed</span>
                          ) : (
                            <span className={styles.rating}>{candidate.rating.toFixed(1)}</span>
                          )}
                        </div>
                        {plan.data?.publicRatings.some(r => r.agentId === candidate.id) && (
                          <RatingList rows={plan.data.publicRatings.filter(r => r.agentId === candidate.id)} />
                        )}
                      </div>
                    ))}
                  </div>
                </Disclosure>
              ) : null}

              <Disclosure title="All tasks by step" subtitle={`${totalTasks} total`}>
                <div className={styles.taskGroups}>
                  {journeyStates.map((state) => {
                    const items = stageContent[state].checklist;

                    if (items.length === 0) {
                      return null;
                    }

                    return (
                      <div key={state}>
                        <h3 className={styles.subheading}>{stageContent[state].label}</h3>
                        <div className={styles.checklist}>
                          {items.map((item) => {
                            const done = isTaskDone(state, item.title);

                            return (
                              <div key={`${state}-${item.title}`} className={styles.checklistItem}>
                                <span className={`${styles.dot} ${done ? styles.dotDone : ""}`} />
                                <div>
                                  <strong>{item.title}</strong>
                                  <TaskOwner actor={actor} owner={item.owner} />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Disclosure>
            </section>

            <p className={styles.footerNote}>
              Viewing as <strong>{actorLabels[actor]}</strong> &middot; <Link href="/">Choose a side</Link>{" "}
              {isDemo || sessionUser?.role === "admin" ? (
                <>
                  &middot; <Link href="/admin/stage-content">Content editor</Link> &middot;{" "}
                  <Link href="/admin/seller-journey">Journey admin</Link>
                </>
              ) : null}
              {isDemo ? null : <> &middot; Data source: {persistence}</>}
            </p>
          </>
        )}
      </div>
      <ChatBot />
    </main>
  );
}
