"use client";

import { ChevronDown, GripVertical, Link2, ListMusic, Play, TriangleAlert, X } from "lucide-react";
import { AnimatePresence, motion, useDragControls } from "motion/react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { flushSync } from "react-dom";

import { embedUrl, parseYouTubeLink, sourceKey, type YouTubeLinkProblem, type YouTubeSource } from "@/lib/client/youtube";
import {
  applyUpdate,
  decodeMemory,
  encodeMemory,
  formatPosition,
  listeningMessage,
  NO_STATUS,
  parsePlayerMessage,
  PLAYER_STORAGE_KEY,
  positionToKeep,
  subscribeMessage,
  YOUTUBE_ORIGIN,
  type PlayerMemory,
  type PlayerProblem,
  type PlayerStatus,
} from "@/lib/client/youtube-player";

import { useStore, useTracker } from "./tracker";
import { cx, easeOut } from "./ui";

/** A player that has been started: which playlist or video it is for, and the address it was started with. */
export interface Playback {
  key: string;
  src: string;
}

const LINK_PROBLEMS: Record<YouTubeLinkProblem, string> = {
  "not-youtube": "That doesn’t look like a YouTube link. Copy the address of a playlist or a video and paste it here.",
  "nothing-to-play": "That YouTube page has nothing to play. Open a playlist or a video and copy its link.",
  "private-list":
    "Watch later and Liked videos belong to your account and can’t be played here. Add the videos to a playlist that is Public or Unlisted.",
};

const PLAYER_PROBLEMS: Record<PlayerProblem, string> = {
  unavailable: "This video is private or no longer exists.",
  "not-embeddable": "The owner of this video only allows it to be played on YouTube itself.",
  failed: "YouTube couldn’t play this video.",
};

/** How often the player is told that this page is listening, until it answers. */
const HELLO_EVERY_MS = 700;
const HELLO_ATTEMPTS = 12;
/** While something plays, its position is written down this often. */
const REMEMBER_EVERY_MS = 5_000;

function readMemory(key: string): PlayerMemory {
  try {
    const raw = window.localStorage.getItem(PLAYER_STORAGE_KEY);
    return decodeMemory(raw === null ? null : JSON.parse(raw), key);
  } catch {
    return { position: null, title: null };
  }
}

function writeMemory(key: string, memory: PlayerMemory): void {
  try {
    window.localStorage.setItem(PLAYER_STORAGE_KEY, JSON.stringify(encodeMemory(key, memory)));
  } catch {
    // Without storage the player simply starts from the beginning next time.
  }
}

/** What has been heard from one player since it was started. */
interface Heard {
  src: string;
  status: PlayerStatus;
  /** Whether anything has played: a player that is merely loading knows no position worth keeping. */
  played: boolean;
  title: string | null;
  rememberedAt: number;
}

/**
 * Follows what a player is doing and remembers where it is. All of it is a
 * bonus: a player that never answers plays just the same.
 *
 * `key` names the playlist or video, `src` is the address the player was
 * started with (`null` while there is no player).
 */
function usePlayerStatus(
  key: string,
  src: string | null,
): { status: PlayerStatus; onLoad: (event: SyntheticEvent<HTMLIFrameElement>) => void } {
  const [reported, setReported] = useState<{ src: string; status: PlayerStatus } | null>(null);
  // The frame, once its page has loaded: before that there is nobody to talk to.
  const [loaded, setLoaded] = useState<{ frame: HTMLIFrameElement; src: string; times: number } | null>(null);
  const heard = useRef<Heard | null>(null);

  const onLoad = useCallback((event: SyntheticEvent<HTMLIFrameElement>) => {
    const frame = event.currentTarget;
    setLoaded((previous) => ({
      frame,
      src: frame.getAttribute("src") ?? "",
      times: previous?.frame === frame ? previous.times + 1 : 1,
    }));
  }, []);

  useEffect(() => {
    if (loaded === null || src === null || loaded.src !== src) return;
    const { frame } = loaded;

    if (heard.current?.src !== src) {
      heard.current = { src, status: NO_STATUS, played: false, title: null, rememberedAt: 0 };
    }
    const memory = heard.current;
    let answered = false;

    const remember = () => {
      if (!memory.played) return;
      memory.rememberedAt = Date.now();
      writeMemory(key, { position: positionToKeep(memory.status), title: memory.status.title ?? memory.title });
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== YOUTUBE_ORIGIN || event.source !== frame.contentWindow) return;
      answered = true;
      const update = parsePlayerMessage(event.data);
      if (!update) return;

      const before = memory.status;
      const status = applyUpdate(before, update);
      if (status === before) return;
      memory.status = status;
      if (status.title) memory.title = status.title;
      if (status.state === "playing") memory.played = true;

      // The seconds tick by several times a second. Everything else is shown, and kept, at once.
      const turned = (Object.keys(status) as (keyof PlayerStatus)[]).some(
        (field) => field !== "seconds" && status[field] !== before[field],
      );
      if (turned) setReported({ src, status });
      if (turned || Date.now() - memory.rememberedAt >= REMEMBER_EVERY_MS) remember();
    };

    const say = (message: string) => {
      try {
        frame.contentWindow?.postMessage(message, YOUTUBE_ORIGIN);
      } catch {
        // The frame is gone: there is nobody to talk to.
      }
    };
    const hello = () => {
      const id = "study-tracker";
      say(listeningMessage(id));
      say(subscribeMessage(id, "onStateChange"));
      say(subscribeMessage(id, "onError"));
    };

    window.addEventListener("message", onMessage);
    window.addEventListener("pagehide", remember);
    hello();
    let attempts = 1;
    const repeat = setInterval(() => {
      if (answered || attempts >= HELLO_ATTEMPTS) return clearInterval(repeat);
      attempts += 1;
      hello();
    }, HELLO_EVERY_MS);

    return () => {
      clearInterval(repeat);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("pagehide", remember);
      remember();
    };
  }, [loaded, src, key]);

  return { status: reported !== null && reported.src === src ? reported.status : NO_STATUS, onLoad };
}

/**
 * Stands in for the player until it is started: a still picture of the video
 * and a button. The player itself, with everything it loads, only comes then.
 */
function Poster({ source, memory, onStart }: { source: YouTubeSource; memory: PlayerMemory; onStart: () => void }) {
  const video = memory.position?.video ?? source.video ?? null;
  const [pictureFailed, setPictureFailed] = useState(false);
  const resumeAt = memory.position !== null && memory.position.seconds > 0 ? memory.position.seconds : null;
  const what = memory.title ?? (source.kind === "playlist" ? "your playlist" : "your video");

  return (
    <button
      type="button"
      aria-label={resumeAt === null ? `Play ${what}` : `Continue ${what} at ${formatPosition(resumeAt)}`}
      className="group absolute inset-0 grid place-items-center overflow-hidden bg-[radial-gradient(circle_at_30%_20%,rgb(255_255_255/0.12),transparent_60%),rgb(8_11_19)]"
      onClick={onStart}
    >
      {video && !pictureFailed && (
        // A plain <img>: the picture comes straight from YouTube, in the size it has.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`https://i.ytimg.com/vi/${video}/hqdefault.jpg`}
          alt=""
          className="absolute inset-0 size-full object-cover opacity-60 transition-opacity duration-300 group-hover:opacity-75"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setPictureFailed(true)}
        />
      )}
      <span className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" aria-hidden="true" />
      <span className="relative grid size-10 place-items-center rounded-full bg-white text-ink shadow-[0_10px_40px_-10px_rgb(0_0_0/0.8)] transition-transform duration-200 group-hover:scale-105 roomy:size-14">
        <Play className="ml-0.5 size-4 roomy:size-5" fill="currentColor" strokeWidth={0} aria-hidden="true" />
      </span>
      <span
        className="absolute inset-x-2.5 bottom-1.5 truncate text-left text-[11px] text-white/85 roomy:inset-x-3.5 roomy:bottom-3 roomy:text-xs"
        aria-hidden="true"
      >
        {resumeAt === null ? "Play" : `Continue at ${formatPosition(resumeAt)}`}
      </span>
    </button>
  );
}

function LinkForm({
  hasSource,
  autoFocus,
  fieldRef,
  onSource,
}: {
  hasSource: boolean;
  autoFocus: boolean;
  fieldRef?: RefObject<HTMLInputElement | null>;
  onSource: (source: YouTubeSource) => void;
}) {
  const fieldId = useId();
  const errorId = useId();
  const [link, setLink] = useState("");
  const [problem, setProblem] = useState<YouTubeLinkProblem | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parseYouTubeLink(link);
    if (!parsed.ok) {
      setProblem(parsed.problem);
      return;
    }
    setProblem(null);
    setLink("");
    // Leave the field, so that Space reaches the timer again.
    if (document.activeElement instanceof HTMLElement && event.currentTarget.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    onSource(parsed.source);
  }

  return (
    <div className="p-2.5">
      <form
        onSubmit={submit}
        // The link is checked here, with a message in the app's own words.
        noValidate
        className="flex h-10 items-center rounded-full border border-white/14 pr-1 pl-3.5 transition-colors focus-within:border-white/45"
      >
        <Link2 className="size-3.5 shrink-0 text-white/45" aria-hidden="true" />
        <label htmlFor={fieldId} className="sr-only">
          Link to a YouTube playlist or video
        </label>
        <input
          ref={fieldRef}
          id={fieldId}
          type="url"
          inputMode="url"
          placeholder={hasSource ? "Paste another playlist or video link" : "Paste a YouTube playlist link"}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus={autoFocus}
          aria-invalid={problem !== null}
          aria-describedby={problem ? errorId : undefined}
          // 16px on phones: anything smaller makes iOS zoom into the page when the field is tapped.
          className="min-w-0 flex-1 bg-transparent px-2.5 text-base text-white outline-none placeholder:text-white/35 focus-visible:outline-none sm:text-[13px]"
          value={link}
          onChange={(event) => {
            setLink(event.target.value);
            setProblem(null);
          }}
        />
        {link.trim() !== "" && (
          <button
            type="submit"
            className="h-8 shrink-0 rounded-full bg-white px-3.5 text-xs font-medium text-ink transition-colors hover:bg-white/90"
          >
            Play
          </button>
        )}
      </form>
      {problem && (
        <p id={errorId} role="alert" className="px-1.5 pt-2 text-xs leading-relaxed text-rose-300">
          {LINK_PROBLEMS[problem]}
        </p>
      )}
    </div>
  );
}

const BAR_BUTTON =
  "grid size-8 shrink-0 place-items-center rounded-full text-white/60 transition-colors hover:bg-white/10 hover:text-white";

/**
 * The title of the card, the buttons that put it away, and the handle to drag
 * it by. A bar along the top; where the card is a low strip, it stands
 * `beside` the small player instead.
 */
function TitleBar({
  title,
  running,
  beside = false,
  link,
  onGrab,
  onHide,
  onStop,
}: {
  title: string;
  /** A player has been started. */
  running: boolean;
  beside?: boolean;
  /** Where the card is a low strip, the link field is put away until asked for. */
  link?: { open: boolean; controls: string; onToggle: () => void };
  onGrab: (event: ReactPointerEvent) => void;
  onHide: () => void;
  onStop: () => void;
}) {
  return (
    <header
      className={cx(
        "flex min-w-0 cursor-grab touch-none select-none active:cursor-grabbing",
        beside
          ? "h-full flex-col justify-between gap-1 py-2 pr-1.5 pl-1 roomy:h-11 roomy:flex-row roomy:items-center roomy:justify-start roomy:py-0 roomy:pl-2"
          : "h-11 items-center gap-1 pr-1.5 pl-2",
      )}
      onPointerDown={(event) => {
        // The buttons are for pressing, not for dragging.
        if (event.target instanceof Element && event.target.closest("button")) return;
        onGrab(event);
      }}
    >
      <GripVertical
        className={cx("size-4 shrink-0 text-white/30", beside && "hidden roomy:block")}
        strokeWidth={1.7}
        aria-hidden="true"
      />
      <h2
        className={cx(
          "min-w-0 text-[13px] text-white/85",
          beside
            ? "line-clamp-3 px-1.5 leading-snug tight:line-clamp-2 roomy:line-clamp-1 roomy:flex-1 roomy:px-0 roomy:leading-normal"
            : "flex-1 truncate",
        )}
      >
        {title}
      </h2>
      <div className="flex shrink-0 items-center justify-end">
        {link && (
          <button
            type="button"
            aria-label="Play another playlist or video"
            aria-expanded={link.open}
            aria-controls={link.controls}
            className={cx(BAR_BUTTON, "roomy:hidden", link.open && "bg-white/10 text-white")}
            onClick={link.onToggle}
          >
            <Link2 className="size-4" strokeWidth={1.8} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          aria-label={running ? "Hide the player and keep it playing" : "Hide the player"}
          title={running ? "Hide (keeps playing)" : "Hide"}
          className={BAR_BUTTON}
          onClick={onHide}
        >
          <ChevronDown className="size-4" strokeWidth={1.8} aria-hidden="true" />
        </button>
        {running && (
          <button type="button" aria-label="Stop and close the player" title="Stop and close" className={BAR_BUTTON} onClick={onStop}>
            <X className="size-4" strokeWidth={1.8} aria-hidden="true" />
          </button>
        )}
      </div>
    </header>
  );
}

/**
 * The card for one playlist or video. It is mounted afresh for another one,
 * and when the player is started or stopped, so that nothing lingers.
 *
 * The same elements make up both shapes of the card (see `roomy` in
 * globals.css): a player that is moved to another place in the page starts
 * over, which resizing the window or turning a phone on its side must not cause.
 */
function SourceCard({
  source,
  src,
  dragging,
  onGrab,
  onStart,
  onSource,
  onHide,
  onStop,
}: {
  source: YouTubeSource;
  /** The address the player was started with; `null` while it has not been started. */
  src: string | null;
  dragging: boolean;
  onGrab: (event: ReactPointerEvent) => void;
  onStart: (src: string) => void;
  onSource: (source: YouTubeSource) => void;
  onHide: () => void;
  onStop: () => void;
}) {
  const key = sourceKey(source);
  const [memory] = useState(() => readMemory(key));
  const { status, onLoad } = usePlayerStatus(key, src);
  const title = status.title ?? memory.title;

  const linkId = useId();
  const linkField = useRef<HTMLInputElement>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const toggleLink = () => {
    // Shown at once, so that the keyboard of a phone comes up with this very tap.
    flushSync(() => setLinkOpen(!linkOpen));
    if (!linkOpen) linkField.current?.focus();
  };

  return (
    <>
      {/* Where height is short the player gives way, so that the card stays clear of the timer's buttons. */}
      <div className="grid grid-cols-[min(50%,11.625rem)_minmax(0,1fr)] sm:grid-cols-[minmax(0,11fr)_minmax(0,9fr)] tight:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] roomy:block">
        <div className="order-2 min-w-0 roomy:order-none">
          <TitleBar
            title={title ?? (source.kind === "playlist" ? "YouTube playlist" : "YouTube video")}
            running={src !== null}
            beside
            link={{ open: linkOpen, controls: linkId, onToggle: toggleLink }}
            onGrab={onGrab}
            onHide={onHide}
            onStop={onStop}
          />
        </div>

        <div className="order-1 p-1.5 roomy:order-none roomy:p-0">
          <div className="relative aspect-video overflow-hidden rounded-[0.85rem] bg-black roomy:rounded-none">
            {src === null ? (
              <Poster
                source={source}
                memory={memory}
                onStart={() => onStart(embedUrl(source, { origin: window.location.origin, autoplay: true, resume: memory.position }))}
              />
            ) : (
              <iframe
                // A new frame for a new address: changing the address of a frame would add a step to the Back button.
                key={src}
                src={src}
                title={title ? `YouTube: ${title}` : "YouTube player"}
                // Only what a player needs. (It can start with sound because a click started it.)
                allow="autoplay; encrypted-media; picture-in-picture; clipboard-write"
                allowFullScreen
                // YouTube refuses to play for a page that does not say where it is embedded.
                referrerPolicy="strict-origin-when-cross-origin"
                // While the card is dragged, the pointer must not disappear into the player.
                className={cx("absolute inset-0 size-full", dragging && "pointer-events-none")}
                onLoad={onLoad}
              />
            )}
          </div>
        </div>
      </div>

      {status.problem && (
        <p role="alert" className="flex items-start gap-2 px-4 pt-2 pb-1 text-xs leading-relaxed text-amber-200/90 roomy:pt-3 roomy:pb-0">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            {PLAYER_PROBLEMS[status.problem]}{" "}
            {status.video && (
              <a
                className="underline underline-offset-2 hover:text-white"
                href={`https://www.youtube.com/watch?v=${status.video}${source.kind === "playlist" ? `&list=${source.list}` : ""}`}
                target="_blank"
                rel="noreferrer"
              >
                Open it on YouTube
              </a>
            )}
          </span>
        </p>
      )}

      <div id={linkId} className={linkOpen ? undefined : "hidden roomy:block"}>
        <LinkForm hasSource autoFocus={false} fieldRef={linkField} onSource={onSource} />
      </div>
    </>
  );
}

/**
 * The YouTube player: a small card that floats above the page and can be
 * dragged out of the way by its title.
 *
 * Hiding it leaves it playing; closing it stops it.
 */
export function PlayerDock({
  playback,
  blocked,
  focusLink,
  onPlayback,
  onHidden,
}: {
  /** The player that is running, if any. It stays alive while the card is hidden. */
  playback: Playback | null;
  /** A panel is open in front of the page: the card must not be reachable. */
  blocked: boolean;
  /** The card was opened by hand just now: without a playlist yet, the cursor goes to the link field. */
  focusLink: boolean;
  onPlayback: (playback: Playback | null) => void;
  /** The card was put away from within: the focus needs a new home. */
  onHidden: () => void;
}) {
  const store = useStore();
  const { source, open } = useTracker((state) => state.settings.player);
  const area = useRef<HTMLDivElement>(null);
  const controls = useDragControls();
  const [dragging, setDragging] = useState(false);

  const grab = (event: ReactPointerEvent) => controls.start(event);
  const hide = () => {
    store.updateSettings({ player: { source, open: false } });
    onHidden();
  };
  const stop = () => {
    onPlayback(null);
    hide();
  };
  const choose = (next: YouTubeSource) => {
    store.updateSettings({ player: { source: next, open: true } });
    // A link that was just pasted starts where it says, not where the playlist was left earlier.
    onPlayback({ key: sourceKey(next), src: embedUrl(next, { origin: window.location.origin, autoplay: true }) });
  };

  return (
    <div
      ref={area}
      className="pointer-events-none fixed inset-x-2 top-2 bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-20 sm:inset-3"
      inert={!open || blocked}
    >
      <AnimatePresence>
        {(open || playback !== null) && (
          <motion.section
            key="player"
            aria-label="YouTube player"
            className="glass absolute inset-x-0 bottom-0 max-w-[26rem] overflow-hidden rounded-[1.25rem] bg-[rgb(10_13_22/0.82)] sm:right-auto sm:w-[22rem] roomy:w-[20rem] roomy:rounded-3xl"
            drag
            dragControls={controls}
            dragListener={false}
            dragConstraints={area}
            dragElastic={0}
            dragMomentum={false}
            onDragStart={() => setDragging(true)}
            onDragEnd={() => setDragging(false)}
            initial={{ opacity: 0 }}
            // Only its opacity: the position belongs to whoever dragged the card.
            animate={{ opacity: open ? 1 : 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25, ease: easeOut }}
            style={{ pointerEvents: open ? "auto" : "none" }}
          >
            {source ? (
              <SourceCard
                key={`${sourceKey(source)}:${playback ? "on" : "off"}`}
                source={source}
                src={playback?.src ?? null}
                dragging={dragging}
                onGrab={grab}
                onStart={(src) => onPlayback({ key: sourceKey(source), src })}
                onSource={choose}
                onHide={hide}
                onStop={stop}
              />
            ) : (
              <>
                <TitleBar title="YouTube player" running={false} onGrab={grab} onHide={hide} onStop={stop} />
                <div className="flex flex-col items-center px-6 pt-1 pb-1 text-center sm:pt-3 sm:pb-2">
                  <ListMusic className="hidden size-6 text-white/30 sm:block" strokeWidth={1.5} aria-hidden="true" />
                  <p className="text-sm leading-relaxed text-white/75 sm:mt-3">Play a YouTube playlist while you study.</p>
                  <p className="mt-1 text-xs leading-relaxed text-white/45">
                    Paste its link below. A single video works too. The playlist has to be Public or Unlisted.
                  </p>
                </div>
                <LinkForm hasSource={false} autoFocus={focusLink} onSource={choose} />
              </>
            )}
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}
