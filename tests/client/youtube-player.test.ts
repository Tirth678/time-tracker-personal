import { describe, expect, it } from "vitest";

import { embedUrl, sourceKey, type YouTubeSource } from "../../lib/youtube";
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
  positionToKeep,
  shownValue,
  subscribeMessage,
  type PlayerStatus,
  type Press,
} from "../../lib/client/youtube-player";

const VIDEO = "jfKfPfyJRdk";
const OTHER = "5qap5aO4i9A";
const playlist: YouTubeSource = { kind: "playlist", list: "PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf" };
const single: YouTubeSource = { kind: "video", video: VIDEO };

/** A message as the player posts it: a JSON string. */
const posted = (event: string, info: unknown) => JSON.stringify({ event, info, id: "study", channel: "widget" });

describe("messages from the player", () => {
  it("reads what is playing from a full report", () => {
    const message = posted("initialDelivery", {
      apiInterface: ["playVideo", "pauseVideo"],
      playerState: 5,
      currentTime: 0,
      duration: 3721.5,
      videoData: { video_id: VIDEO, author: "Lofi Girl", title: "  lofi hip hop radio \n beats to relax/study to " },
      playlist: [VIDEO, OTHER, "dQw4w9WgXcQ"],
      playlistIndex: 0,
      volume: 80,
      muted: false,
    });
    expect(parsePlayerMessage(message)).toEqual({
      state: "cued",
      seconds: 0,
      video: VIDEO,
      title: "lofi hip hop radio beats to relax/study to",
      count: 3,
      index: 0,
      muted: false,
    });
  });

  it("reads the small reports that follow", () => {
    expect(parsePlayerMessage(posted("infoDelivery", { currentTime: 73.41 }))).toEqual({ seconds: 73.41 });
    expect(parsePlayerMessage(posted("infoDelivery", { playerState: 1 }))).toEqual({ state: "playing" });
    expect(parsePlayerMessage(posted("infoDelivery", { playlistIndex: 4 }))).toEqual({ index: 4 });
    expect(parsePlayerMessage(posted("infoDelivery", { muted: true, volume: 80 }))).toEqual({ muted: true });
    expect(parsePlayerMessage(posted("onStateChange", 2))).toEqual({ state: "paused" });
    expect(parsePlayerMessage(posted("onStateChange", 0))).toEqual({ state: "ended" });
    expect(parsePlayerMessage(posted("onStateChange", 3))).toEqual({ state: "buffering" });
    expect(parsePlayerMessage(posted("onStateChange", -1))).toEqual({ state: "unstarted" });
    // Already an object, as some browsers' extensions re-post it.
    expect(parsePlayerMessage({ event: "infoDelivery", info: { currentTime: 5 } })).toEqual({ seconds: 5 });
  });

  it("tells the reasons a video cannot be played apart", () => {
    expect(parsePlayerMessage(posted("onError", 100))).toEqual({ problem: "unavailable" });
    expect(parsePlayerMessage(posted("onError", 2))).toEqual({ problem: "unavailable" });
    expect(parsePlayerMessage(posted("onError", 101))).toEqual({ problem: "not-embeddable" });
    expect(parsePlayerMessage(posted("onError", 150))).toEqual({ problem: "not-embeddable" });
    expect(parsePlayerMessage(posted("onError", 5))).toEqual({ problem: "failed" });
    expect(parsePlayerMessage(posted("onError", 153))).toEqual({ problem: "failed" });
  });

  it("ignores everything that is not a report it understands", () => {
    for (const data of [
      null,
      undefined,
      42,
      "",
      "not json",
      "[1,2,3]",
      "null",
      {},
      [],
      posted("onReady", null),
      posted("apiInfoDelivery", { something: 1 }),
      posted("infoDelivery", null),
      posted("infoDelivery", { volume: 40, muted: "yes" }),
      posted("onStateChange", 99),
      posted("onStateChange", "1"),
      posted("onError", "150"),
      // From a build tool's overlay, a browser extension, …
      JSON.stringify({ type: "webpackOk" }),
      { source: "react-devtools-bridge", payload: {} },
      `{"event":"infoDelivery","info":{"currentTime":1},"padding":"${"x".repeat(600_000)}"}`,
    ]) {
      expect(parsePlayerMessage(data)).toBeNull();
    }
  });

  it("does not take a value for more than it is", () => {
    const parse = (info: unknown) => parsePlayerMessage(posted("infoDelivery", info));
    expect(parse({ currentTime: -3 })).toBeNull();
    expect(parse({ currentTime: "12" })).toBeNull();
    expect(parse({ currentTime: null, playerState: 1 })).toEqual({ state: "playing" });
    expect(parse({ videoData: { video_id: "../../etc/passwd", title: "x" } })).toEqual({ title: "x" });
    expect(parse({ videoData: { video_id: "videoseries" } })).toBeNull();
    expect(parse({ videoData: { video_id: VIDEO, title: "" } })).toEqual({ video: VIDEO });
    expect(parse({ videoData: { video_id: VIDEO, title: 7 } })).toEqual({ video: VIDEO });
    expect(parse({ videoData: "nope", playlist: "nope", playlistIndex: 1.5 })).toBeNull();
    expect(parse({ playlist: [], playlistIndex: -1 })).toBeNull();
    expect(parse({ playlist: null, playlistIndex: 0 })).toEqual({ index: 0 });
    expect(parse({ videoData: { title: "t".repeat(500) } })?.title).toHaveLength(200);
  });
});

describe("messages to the player", () => {
  it("are the ones its protocol knows", () => {
    expect(JSON.parse(listeningMessage("study"))).toEqual({ event: "listening", id: "study", channel: "widget" });
    expect(JSON.parse(subscribeMessage("study", "onError"))).toEqual({
      event: "command",
      func: "addEventListener",
      args: ["onError"],
      id: "study",
      channel: "widget",
    });
    for (const command of ["playVideo", "pauseVideo", "nextVideo", "previousVideo", "mute", "unMute"] as const) {
      expect(JSON.parse(commandMessage("study", command))).toEqual({
        event: "command",
        func: command,
        args: [],
        id: "study",
        channel: "widget",
      });
    }
  });
});

describe("the status of the player", () => {
  const playing: PlayerStatus = {
    ...NO_STATUS,
    state: "playing",
    video: VIDEO,
    title: "First",
    seconds: 120,
    index: 0,
    count: 3,
    muted: false,
  };

  it("gathers what the messages report", () => {
    let status = NO_STATUS;
    status = applyUpdate(status, { state: "cued", video: VIDEO, title: "First", count: 3, index: 0, seconds: 0 });
    status = applyUpdate(status, { state: "playing" });
    status = applyUpdate(status, { seconds: 12.5 });
    status = applyUpdate(status, { muted: true });
    expect(status).toEqual({
      state: "playing",
      video: VIDEO,
      title: "First",
      seconds: 12.5,
      index: 0,
      count: 3,
      muted: true,
      problem: null,
    });
  });

  it("knows whether something plays, once the player has said", () => {
    expect(isPlaying(NO_STATUS)).toBeNull();
    expect(isPlaying(playing)).toBe(true);
    expect(isPlaying({ ...playing, state: "buffering" })).toBe(true);
    for (const state of ["paused", "ended", "cued", "unstarted"] as const) expect(isPlaying({ ...playing, state })).toBe(false);
  });

  it("stays the very same object when a message changes nothing", () => {
    expect(applyUpdate(playing, { seconds: 120 })).toBe(playing);
    expect(applyUpdate(playing, { state: "playing", video: VIDEO, title: "First", muted: false })).toBe(playing);
    expect(applyUpdate(playing, {})).toBe(playing);
    expect(applyUpdate(playing, { seconds: 121 })).not.toBe(playing);
  });

  it("starts afresh when the next video begins", () => {
    const next = applyUpdate({ ...playing, problem: "failed" }, { video: OTHER, index: 1 });
    expect(next).toEqual({
      state: "playing",
      video: OTHER,
      title: null,
      seconds: 0,
      index: 1,
      count: 3,
      muted: false,
      problem: null,
    });
    // The new title may arrive in the same message, or in a later one.
    expect(applyUpdate(playing, { video: OTHER, title: "Second", seconds: 3 })).toMatchObject({ title: "Second", seconds: 3 });
    expect(applyUpdate(next, { title: "Second" }).title).toBe("Second");
  });

  it("keeps a problem until something plays again", () => {
    const broken = applyUpdate(playing, { problem: "not-embeddable" });
    expect(broken.problem).toBe("not-embeddable");
    expect(applyUpdate(broken, { state: "unstarted" }).problem).toBe("not-embeddable");
    expect(applyUpdate(broken, { seconds: 1 }).problem).toBe("not-embeddable");
    expect(applyUpdate(broken, { state: "playing" }).problem).toBeNull();
    expect(applyUpdate(broken, { video: OTHER }).problem).toBeNull();
  });
});

describe("a press on a button beside the player", () => {
  /** What the play button shows through a series of events: `true` for "playing". */
  function button(assumed: boolean) {
    let press: Press<boolean> | null = null;
    let reported: boolean | null = null;
    return {
      press(value: boolean) {
        press = { value, reportedThen: reported };
      },
      report(value: boolean | null) {
        reported = value;
        press = keepPress(press, reported);
      },
      get shows() {
        return shownValue(press, reported, assumed);
      },
    };
  }

  it("shows what the player reports, and what is assumed until it has said anything", () => {
    const play = button(true);
    expect(play.shows).toBe(true);
    play.report(false);
    expect(play.shows).toBe(false);
    play.report(true);
    expect(play.shows).toBe(true);
  });

  it("counts at once, before the player has answered", () => {
    const play = button(true);
    play.report(true);
    play.press(false);
    expect(play.shows).toBe(false);
    // The player follows: nothing changes on screen.
    play.report(false);
    expect(play.shows).toBe(false);
  });

  it("is over once the player has said something new, and does not come back", () => {
    const play = button(true);
    play.report(false);
    play.press(true);
    play.report(true);
    // Paused again, this time in the player itself: just what it reported when "play" was pressed.
    play.report(false);
    expect(play.shows).toBe(false);
  });

  it("is all there is to go by with a player that says nothing", () => {
    const play = button(true);
    play.press(false);
    expect(play.shows).toBe(false);
    play.press(true);
    expect(play.shows).toBe(true);
    // Should it speak up after all, its word counts.
    play.press(false);
    play.report(true);
    expect(play.shows).toBe(true);
  });

  it("is kept as it is while the player repeats itself", () => {
    const press: Press<boolean> = { value: false, reportedThen: true };
    expect(keepPress(press, true)).toBe(press);
    expect(keepPress(press, false)).toBeNull();
    expect(keepPress(press, null)).toBeNull();
    expect(keepPress(null, true)).toBeNull();
  });
});

describe("where to continue next time", () => {
  const at = (overrides: Partial<PlayerStatus>): PlayerStatus => ({ ...NO_STATUS, video: VIDEO, state: "playing", ...overrides });

  it("is where the video was", () => {
    expect(positionToKeep(at({ seconds: 754.9 }))).toEqual({ video: VIDEO, seconds: 754 });
    expect(positionToKeep(at({ seconds: 754.9, state: "paused" }))).toEqual({ video: VIDEO, seconds: 754 });
    expect(positionToKeep(at({ seconds: 30, index: 2, count: 5 }))).toEqual({ video: VIDEO, seconds: 30 });
  });

  it("is nowhere before anything has played", () => {
    expect(positionToKeep(NO_STATUS)).toBeNull();
    expect(positionToKeep(at({ seconds: 0, state: "cued" }))).toBeNull();
    expect(positionToKeep(at({ seconds: 4.9 }))).toBeNull();
    expect(positionToKeep(at({ seconds: 4.9, index: 0, count: 5 }))).toBeNull();
    expect(positionToKeep(at({ seconds: 5 }))).toEqual({ video: VIDEO, seconds: 5 });
  });

  it("is the start of a later video of a playlist, even in its first seconds", () => {
    expect(positionToKeep(at({ seconds: 1.2, index: 3, count: 5 }))).toEqual({ video: VIDEO, seconds: 1 });
    expect(positionToKeep(at({ seconds: 0, index: 1, count: 5, state: "buffering" }))).toEqual({ video: VIDEO, seconds: 0 });
  });

  it("is the beginning again once everything has been played", () => {
    expect(positionToKeep(at({ seconds: 3600, state: "ended" }))).toBeNull();
    expect(positionToKeep(at({ seconds: 200, state: "ended", index: 4, count: 5 }))).toBeNull();
    // In the middle of a playlist the next video follows: nothing of this one is left to play.
    expect(positionToKeep(at({ seconds: 200, state: "ended", index: 2, count: 5 }))).toEqual({ video: VIDEO, seconds: 0 });
  });
});

describe("what is remembered about the player", () => {
  const stored = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

  it("survives being stored", () => {
    const memory = { position: { video: OTHER, seconds: 754 }, title: "Second" };
    expect(decodeMemory(stored(encodeMemory(sourceKey(playlist), memory)), sourceKey(playlist))).toEqual(memory);
    expect(decodeMemory(stored(encodeMemory(sourceKey(single), { position: null, title: null })), sourceKey(single))).toEqual({
      position: null,
      title: null,
    });
  });

  it("only counts for the playlist or video it was stored for", () => {
    const value = stored(encodeMemory(sourceKey(playlist), { position: { video: OTHER, seconds: 754 }, title: "Second" }));
    expect(decodeMemory(value, sourceKey(single))).toEqual({ position: null, title: null });
    expect(decodeMemory(value, sourceKey({ ...playlist, list: "PLanotherPlaylist0123456789" }))).toEqual({
      position: null,
      title: null,
    });
    // The same playlist entered at another video is still the same playlist.
    expect(decodeMemory(value, sourceKey({ ...playlist, video: VIDEO, start: 30 })).position).toEqual({ video: OTHER, seconds: 754 });
  });

  it("is checked before it is used", () => {
    const key = sourceKey(playlist);
    for (const value of [null, undefined, "x", 7, [], {}, { source: 5 }]) {
      expect(decodeMemory(value, key)).toEqual({ position: null, title: null });
    }
    expect(decodeMemory({ source: key, position: { video: "bad id", seconds: 3 }, title: 9 }, key)).toEqual({
      position: null,
      title: null,
    });
    expect(decodeMemory({ source: key, position: { video: OTHER, seconds: -1 }, title: "  A \n title " }, key)).toEqual({
      position: null,
      title: "A title",
    });
    expect(decodeMemory({ source: key, position: { video: OTHER, seconds: 12.9 } }, key)).toEqual({
      position: { video: OTHER, seconds: 12 },
      title: null,
    });
  });

  it("leads back to the same place in the player", () => {
    const key = sourceKey(playlist);
    const { position } = decodeMemory(stored(encodeMemory(key, { position: { video: OTHER, seconds: 754 }, title: null })), key);
    const url = new URL(embedUrl(playlist, { origin: "https://study.example", resume: position }));
    expect(url.pathname).toBe(`/embed/${OTHER}`);
    expect(url.searchParams.get("list")).toBe(playlist.list);
    expect(url.searchParams.get("start")).toBe("754");
  });
});

describe("formatPosition", () => {
  it("writes a position as a player does", () => {
    expect(formatPosition(0)).toBe("0:00");
    expect(formatPosition(7)).toBe("0:07");
    expect(formatPosition(754.9)).toBe("12:34");
    expect(formatPosition(3723)).toBe("1:02:03");
    expect(formatPosition(-4)).toBe("0:00");
  });
});
