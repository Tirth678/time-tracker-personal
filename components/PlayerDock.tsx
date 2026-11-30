"use client";

import {
  ChevronDown,
  GripVertical,
  Link2,
  ListMusic,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Trash2,
  TriangleAlert,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useDragControls } from "motion/react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { flushSync } from "react-dom";

import {
  applyUpdate,
  commandMessage,
  decodeMemory,
  encodeMemory,
  formatPosition,
  isPlaying,
  keepPress,
  listeningMessage,
  NO_STATUS,
  parsePlayerMessage,
  PLAYER_STORAGE_KEY,
  positionToKeep,
  shownValue,
  subscribeMessage,
  YOUTUBE_ORIGIN,
  type PlayerCommand,
  type PlayerMemory,
  type PlayerProblem,
  type PlayerStatus,
  type Press,
} from "@/lib/client/youtube-player";
import { embedUrl, parseYouTubeLink, sourceKey, type YouTubeLinkProblem, type YouTubeSource } from "@/lib/youtube";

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

/** The name this page goes by when it talks to the player. */
const LISTENER_ID = "study-tracker";
/** How often the player is told that this page is listening, until it answers. */
const HELLO_EVERY_MS = 700;
const HELLO_ATTEMPTS = 12;
/** While something plays, its position is written down this often. */
const REMEMBER_EVERY_MS = 5_000;
/** How long a button shows what was asked for, before what the player says it does counts again. */
const PRESS_HOLDS_MS = 1_500;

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
 * Follows what a player is doing, remembers where it is, and passes on what
 * the buttons beside it ask for. Following it is a bonus: a player that never
 * answers plays just the same.
 *
 * `key` names the playlist or video, `src` is the address the player was
 * started with (`null` while there is no player).
 */
function usePlayer(
  key: string,
  src: string | null,
): {
  status: PlayerStatus;
  /** The player's page has loaded: it can be told what to do. */
  ready: boolean;
  onLoad: (event: SyntheticEvent<HTMLIFrameElement>) => void;
  send: (command: PlayerCommand) => void;
} {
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

  const frame = loaded !== null && loaded.src === src ? loaded.frame : null;
  const send = useCallback(
    (command: PlayerCommand) => {
      try {
        frame?.contentWindow?.postMessage(commandMessage(LISTENER_ID, command), YOUTUBE_ORIGIN);
      } catch {
        // The frame is gone: there is nobody to tell.
      }
    },
    [frame],
  );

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
      say(listeningMessage(LISTENER_ID));
      say(subscribeMessage(LISTENER_ID, "onStateChange"));
      say(subscribeMessage(LISTENER_ID, "onError"));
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

  return {
    status: reported !== null && reported.src === src ? reported.status : NO_STATUS,
    ready: frame !== null,
    onLoad,
    send,
  };
}

/**
 * What a button shows: what the player reports, with a press counting at once
 * so that the button answers before the player has.
 *
 * The press is over when the player reports something new. It is also over
 * after a moment in which the player reported nothing new: then it did not do
 * what was asked, and the button says so. Only with a player that never
 * reports anything (`reported` stays `null`) do the presses count for good:
 * there they are all there is to go by.
 */
function usePressed<T>(reported: T | null, assumed: T): [T, (value: T) => void] {
  const [pressed, setPressed] = useState<Press<T> | null>(null);
  // The player has spoken since the press: the press is over, for good.
  const standing = keepPress(pressed, reported);
  if (standing !== pressed) setPressed(standing);

  useEffect(() => {
    if (standing === null || reported === null) return;
    const timer = setTimeout(() => setPressed(null), PRESS_HOLDS_MS);
    return () => clearTimeout(timer);
  }, [standing, reported]);

  return [shownValue(standing, reported, assumed), (value) => setPressed({ value, reportedThen: reported })];
}

/** Whether the choice goes to a database, as far as is known. Without one it stays in this browser. */
function useSharedChoice(): boolean {
  return useTracker((state) => state.sync.status !== "local" && state.sync.status !== "idle");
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

/** Says so when the choice has not reached the database. Nothing otherwise: the badge in the header covers the rest. */
function UnsavedNote() {
  const unsaved = useTracker((state) => state.settings.player.unsaved);
  const status = useTracker((state) => state.sync.status);
  if (!unsaved || (status !== "error" && status !== "synced")) return null;

  return (
    <p role="status" className="px-1.5 pt-2 text-[11px] leading-relaxed text-white/45">
      {status === "error"
        ? "Not saved for your other devices yet. It will be once the connection is back."
        : "This couldn’t be saved for your other devices. It stays on this one."}
    </p>
  );
}

function LinkForm({
  current,
  autoFocus,
  fieldRef,
  onSource,
  onForget,
}: {
  /** What is chosen now, if anything. */
  current: "playlist" | "video" | null;
  autoFocus: boolean;
  fieldRef?: RefObject<HTMLInputElement | null>;
  onSource: (source: YouTubeSource) => void;
  /** Removes what is chosen now. */
  onForget?: () => void;
}) {
  const fieldId = useId();
  const errorId = useId();
  const [link, setLink] = useState("");
  const [problem, setProblem] = useState<YouTubeLinkProblem | null>(null);
  const [removing, setRemoving] = useState(false);
  const shared = useSharedChoice();
  const hasSource = current !== null;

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

  if (removing && onForget) {
    return (
      <div className="p-2.5">
        <div className="flex min-h-10 flex-wrap items-center justify-end gap-x-1 gap-y-1 pl-1.5 text-xs">
          <p className="min-w-0 flex-1 basis-32 text-white/75">
            Remove this {current}
            {shared ? " on all your devices" : ""}?
          </p>
          <button
            type="button"
            // The question replaced the button that was pressed: the focus stays with the answer.
            autoFocus
            className="rounded-full bg-rose-400/90 px-3 py-1.5 font-medium text-ink transition-colors hover:bg-rose-300"
            onClick={onForget}
          >
            Remove
          </button>
          <button
            type="button"
            className="rounded-full px-2.5 py-1.5 text-white/60 transition-colors hover:text-white"
            onClick={() => setRemoving(false)}
          >
            Keep
          </button>
        </div>
      </div>
    );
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
        {link.trim() !== "" ? (
          <button
            type="submit"
            className="h-8 shrink-0 rounded-full bg-white px-3.5 text-xs font-medium text-ink transition-colors hover:bg-white/90"
          >
            Play
          </button>
        ) : (
          onForget && (
            <button
              type="button"
              aria-label={`Remove this ${current}`}
              title="Remove"
              className="grid size-8 shrink-0 place-items-center rounded-full text-white/35 transition-colors hover:bg-white/10 hover:text-rose-200 focus-visible:text-white"
              onClick={() => setRemoving(true)}
            >
              <Trash2 className="size-[15px]" strokeWidth={1.7} aria-hidden="true" />
            </button>
          )
        )}
      </form>
      {problem ? (
        <p id={errorId} role="alert" className="px-1.5 pt-2 text-xs leading-relaxed text-rose-300">
          {LINK_PROBLEMS[problem]}
        </p>
      ) : (
        hasSource && <UnsavedNote />
      )}
    </div>
  );
}

const CARD_BUTTON =
  "grid size-8 shrink-0 place-items-center rounded-full transition-colors hover:bg-white/10 hover:text-white disabled:pointer-events-none disabled:opacity-35";

/** A round button of the card. Its label is also what the pointer is told. `bright` for the one that matters most. */
function CardButton({
  label,
  title = label,
  bright = false,
  className,
  ...props
}: { label: string; bright?: boolean } & Omit<ComponentProps<"button">, "aria-label">) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      className={cx(CARD_BUTTON, bright ? "text-white" : "text-white/60", className)}
      {...props}
    />
  );
}

/** Starts to drag the card, unless the press is on something that has a use of its own. */
function grabUnlessBusy(event: ReactPointerEvent, grab: (event: ReactPointerEvent) => void): void {
  if (event.target instanceof Element && event.target.closest("button, a, input")) return;
  grab(event);
}

/**
 * The card for one playlist or video. It is mounted afresh for another one,
 * and when the player is started or stopped, so that nothing lingers.
 *
 * The same elements make up every shape of the card (see `roomy` and `tight`
 * in globals.css), only placed differently: a player that is moved to another
 * place in the page starts over, which resizing the window or turning a phone
 * on its side must not cause.
 */
function SourceCard({
  source,
  src,
  dragging,
  onGrab,
  onStart,
  onSource,
  onForget,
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
  onForget: () => void;
  onHide: () => void;
  onStop: () => void;
}) {
  const key = sourceKey(source);
  const [memory] = useState(() => readMemory(key));
  const { status, ready, onLoad, send } = usePlayer(key, src);
  const title = status.title ?? memory.title;
  const running = src !== null;

  // A player is started by a press, so it is taken to play until it says otherwise.
  const [playing, pressPlaying] = usePressed(isPlaying(status), true);
  const [muted, pressMuted] = usePressed(status.muted, false);
  const start = () => onStart(embedUrl(source, { origin: window.location.origin, autoplay: true, resume: memory.position }));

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
      {/*
        Three columns (the player, what is left, the buttons that put the card away) and up to three rows.
        Every piece says at which lines it starts and ends: the `span` shorthands would undo a start that
        was set for another shape of the card.

                  low strip                    short of height                  roomy
          ┌────────┬───────────────┐     ┌──────┬──────────┬──────┐     ┌──────────────┬──────┐
          │        │ title         │     │      │ title    │ ⌄ ✕  │     │ ⠿ title      │ ⌄ ✕  │
          │ player │ ⏮ ⏯ ⏭ 🔊      │     │player│ ⏮ ⏯ ⏭ 🔊 │   🔗 │     │       player        │
          │        │       🔗 ⌄ ✕  │     └──────┴──────────┴──────┘     │      ⏮ ⏯ ⏭ 🔊       │
          └────────┴───────────────┘                                    └─────────────────────┘
      */}
      <div
        className={cx(
          "grid cursor-grab touch-none items-center select-none active:cursor-grabbing",
          // A low strip: the player on the left; beside it the title, the buttons that work the player, and those that put the card away.
          "grid-cols-[min(50%,11.625rem)_minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)_auto] sm:grid-cols-[55%_minmax(0,1fr)_auto]",
          // Where height is short the player gives way and the title moves up beside the buttons,
          // so that the card stays clear of the timer's buttons.
          "tight:grid-cols-[min(40%,8.75rem)_minmax(0,1fr)_auto] tight:grid-rows-[auto_auto]",
          // Where there is room: a bar along the top, the player, and its buttons below it.
          "roomy:grid-cols-[0_minmax(0,1fr)_auto] roomy:grid-rows-[2.75rem_auto_auto]",
        )}
        onPointerDown={(event) => grabUnlessBusy(event, onGrab)}
      >
        <div className="col-start-2 col-end-4 row-start-1 row-end-2 flex min-w-0 items-center gap-1 px-2.5 pt-2 tight:col-end-3 tight:pt-1.5 tight:pr-1 roomy:col-start-1 roomy:col-end-3 roomy:px-2 roomy:pt-0">
          <GripVertical className="hidden size-4 shrink-0 text-white/30 roomy:block" strokeWidth={1.7} aria-hidden="true" />
          <h2 className="line-clamp-1 min-w-0 flex-1 text-[13px] leading-snug break-words text-white/85 sm:line-clamp-2 tight:line-clamp-1 roomy:line-clamp-1 roomy:leading-normal">
            {title ?? (source.kind === "playlist" ? "YouTube playlist" : "YouTube video")}
          </h2>
        </div>

        <div className="col-start-1 col-end-2 row-start-1 row-end-4 p-1.5 tight:row-end-3 roomy:col-end-4 roomy:row-start-2 roomy:row-end-3 roomy:p-0">
          <div className="relative aspect-video overflow-hidden rounded-[0.85rem] bg-black roomy:rounded-none">
            {src === null ? (
              <Poster source={source} memory={memory} onStart={start} />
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

        {/* The player's own buttons do not fit into a player this small, and are out of reach while it loads. */}
        <div
          role="group"
          aria-label="Playback"
          className="col-start-2 col-end-4 row-start-2 row-end-3 flex items-center px-1 tight:pb-1.5 roomy:col-start-1 roomy:row-start-3 roomy:row-end-4 roomy:justify-center roomy:gap-1 roomy:px-2 roomy:pt-2"
        >
          {source.kind === "playlist" && (
            <CardButton label="Previous video" disabled={!ready} onClick={() => send("previousVideo")}>
              <SkipBack className="size-4" fill="currentColor" strokeWidth={1.6} aria-hidden="true" />
            </CardButton>
          )}
          <CardButton
            label={running && playing ? "Pause" : "Play"}
            bright
            disabled={running && !ready}
            onClick={() => {
              if (!running) return start();
              send(playing ? "pauseVideo" : "playVideo");
              pressPlaying(!playing);
            }}
          >
            {running && playing ? (
              <Pause className="size-[18px]" fill="currentColor" strokeWidth={0} aria-hidden="true" />
            ) : (
              <Play className="ml-0.5 size-[18px]" fill="currentColor" strokeWidth={0} aria-hidden="true" />
            )}
          </CardButton>
          {source.kind === "playlist" && (
            <CardButton label="Next video" disabled={!ready} onClick={() => send("nextVideo")}>
              <SkipForward className="size-4" fill="currentColor" strokeWidth={1.6} aria-hidden="true" />
            </CardButton>
          )}
          <CardButton
            label={muted ? "Turn the sound on" : "Turn the sound off"}
            aria-pressed={muted}
            disabled={!ready}
            onClick={() => {
              send(muted ? "unMute" : "mute");
              pressMuted(!muted);
            }}
          >
            {muted ? (
              <VolumeX className="size-4" strokeWidth={1.8} aria-hidden="true" />
            ) : (
              <Volume2 className="size-4" strokeWidth={1.8} aria-hidden="true" />
            )}
          </CardButton>
        </div>

        {/* Where the link field is put away, this brings it out. It sits wherever a row has room for it. */}
        <CardButton
          label="Play another playlist or video"
          aria-expanded={linkOpen}
          aria-controls={linkId}
          bright={linkOpen}
          className={cx(
            "col-start-2 col-end-3 row-start-3 row-end-4 mb-1.5 justify-self-end tight:col-start-3 tight:col-end-4 tight:row-start-2 tight:row-end-3 tight:mr-1.5 roomy:hidden",
            linkOpen && "bg-white/10",
          )}
          onClick={toggleLink}
        >
          <Link2 className="size-4" strokeWidth={1.8} aria-hidden="true" />
        </CardButton>

        <div className="col-start-3 col-end-4 row-start-3 row-end-4 flex items-center justify-self-end pr-1.5 pb-1.5 tight:row-start-1 tight:row-end-2 tight:pt-1.5 tight:pb-0 roomy:row-start-1 roomy:row-end-2 roomy:pb-0">
          <CardButton
            label={running ? "Hide the player and keep it playing" : "Hide the player"}
            title={running ? "Hide (keeps playing)" : "Hide"}
            onClick={onHide}
          >
            <ChevronDown className="size-4" strokeWidth={1.8} aria-hidden="true" />
          </CardButton>
          {running && (
            <CardButton label="Stop and close the player" title="Stop and close" onClick={onStop}>
              <X className="size-4" strokeWidth={1.8} aria-hidden="true" />
            </CardButton>
          )}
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
        <LinkForm current={source.kind} autoFocus={false} fieldRef={linkField} onSource={onSource} onForget={onForget} />
      </div>
    </>
  );
}

/**
 * The YouTube player: a small card that floats above the page and can be
 * dragged out of the way.
 *
 * Hiding it leaves it playing; closing it stops it. What it plays is one of
 * the settings, and with a database the same on every device.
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
  /** The card was put away, or emptied, from within: the focus needs a new home. */
  onHidden: () => void;
}) {
  const store = useStore();
  const { source, open } = useTracker((state) => state.settings.player);
  const area = useRef<HTMLDivElement>(null);
  const controls = useDragControls();
  const [dragging, setDragging] = useState(false);

  const grab = (event: ReactPointerEvent) => controls.start(event);
  const hide = () => {
    store.setPlayerOpen(false);
    onHidden();
  };
  const stop = () => {
    onPlayback(null);
    hide();
  };
  const choose = (next: YouTubeSource) => {
    store.choosePlaylist(next);
    // A link that was just pasted starts where it says, not where the playlist was left earlier.
    onPlayback({ key: sourceKey(next), src: embedUrl(next, { origin: window.location.origin, autoplay: true }) });
  };
  const forget = () => {
    onPlayback(null);
    store.choosePlaylist(null);
    // The button that was pressed goes with the playlist. The focus moves to the header, and from
    // there to the link field where that takes it (see `focusLink`).
    onHidden();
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
            // (On a window that is hardly higher than the card, the timer's buttons come close: it stays to their left.)
            className="glass absolute inset-x-0 bottom-0 max-w-[26rem] overflow-hidden rounded-[1.25rem] bg-[rgb(10_13_22/0.82)] sm:right-auto sm:w-[22rem] roomy:w-[20rem] roomy:rounded-3xl [@media(max-height:339px)]:max-w-[21rem]"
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
                onForget={forget}
                onHide={hide}
                onStop={stop}
              />
            ) : (
              <>
                <div
                  className="flex h-11 cursor-grab touch-none items-center gap-1 pr-1.5 pl-2 select-none active:cursor-grabbing"
                  onPointerDown={(event) => grabUnlessBusy(event, grab)}
                >
                  <GripVertical className="size-4 shrink-0 text-white/30" strokeWidth={1.7} aria-hidden="true" />
                  <h2 className="min-w-0 flex-1 truncate text-[13px] text-white/85">YouTube player</h2>
                  <CardButton label="Hide the player" title="Hide" onClick={hide}>
                    <ChevronDown className="size-4" strokeWidth={1.8} aria-hidden="true" />
                  </CardButton>
                </div>
                <div className="flex flex-col items-center px-6 pt-1 pb-1 text-center sm:pt-3 sm:pb-2">
                  <ListMusic className="hidden size-6 text-white/30 sm:block" strokeWidth={1.5} aria-hidden="true" />
                  <p className="text-sm leading-relaxed text-white/75 sm:mt-3">Play a YouTube playlist while you study.</p>
                  <p className="mt-1 text-xs leading-relaxed text-white/45">
                    Paste its link below. A single video works too. The playlist has to be Public or Unlisted.
                  </p>
                </div>
                <LinkForm current={null} autoFocus={focusLink} onSource={choose} />
              </>
            )}
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}
