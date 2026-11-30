import { describe, expect, it } from "vitest";

import {
  canonicalLink,
  embedUrl,
  fromReference,
  parseYouTubeLink,
  parseYouTubePlaylistId,
  sanitizePosition,
  sanitizeYouTubeSource,
  sourceKey,
  toReference,
  type YouTubeSource,
} from "../../lib/youtube";

const LIST = "PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf";
const VIDEO = "jfKfPfyJRdk";
const source = (text: string) => {
  const link = parseYouTubeLink(text);
  return link.ok ? link.source : link.problem;
};

describe("parseYouTubeLink", () => {
  it.each([
    [`https://www.youtube.com/playlist?list=${LIST}`],
    [`https://youtube.com/playlist?list=${LIST}&si=AbCdEf123`],
    [`https://m.youtube.com/playlist?list=${LIST}`],
    [`https://music.youtube.com/playlist?list=${LIST}&feature=share`],
    [`http://www.youtube.com/playlist?list=${LIST}`],
    [`www.youtube.com/playlist?list=${LIST}`],
    [`youtube.com/playlist?list=${LIST}`],
    [`  https://www.youtube.com/playlist?list=${LIST}  \n`],
    [`https://www.youtube.com/embed/videoseries?list=${LIST}`],
    [`https://www.youtube.com/embed?listType=playlist&list=${LIST}`],
    [`https://www.youtube-nocookie.com/embed/videoseries?list=${LIST}`],
    [LIST],
  ])("recognises a playlist: %s", (text) => {
    expect(source(text)).toEqual({ kind: "playlist", list: LIST });
  });

  it.each([
    [`https://www.youtube.com/watch?v=${VIDEO}&list=${LIST}&index=3`],
    [`https://www.youtube.com/watch?list=${LIST}&v=${VIDEO}`],
    [`https://youtu.be/${VIDEO}?list=${LIST}`],
    [`https://music.youtube.com/watch?v=${VIDEO}&list=${LIST}`],
    [`https://www.youtube.com/embed/${VIDEO}?list=${LIST}`],
  ])("recognises a playlist entered at one of its videos: %s", (text) => {
    expect(source(text)).toEqual({ kind: "playlist", list: LIST, video: VIDEO });
  });

  it.each([
    [`https://www.youtube.com/watch?v=${VIDEO}`],
    [`https://youtu.be/${VIDEO}`],
    [`https://youtu.be/${VIDEO}?si=AbCdEf123`],
    [`youtu.be/${VIDEO}`],
    [`https://www.youtube.com/embed/${VIDEO}`],
    [`https://www.youtube.com/shorts/${VIDEO}`],
    [`https://www.youtube.com/live/${VIDEO}?feature=share`],
    [`https://www.youtube.com/v/${VIDEO}`],
    [`https://m.youtube.com/watch?v=${VIDEO}&feature=youtu.be`],
    [`HTTPS://WWW.YOUTUBE.COM/watch?v=${VIDEO}`],
  ])("recognises a single video: %s", (text) => {
    expect(source(text)).toEqual({ kind: "video", video: VIDEO });
  });

  it("reads where a link says to start", () => {
    expect(source(`https://youtu.be/${VIDEO}?t=90`)).toEqual({ kind: "video", video: VIDEO, start: 90 });
    expect(source(`https://www.youtube.com/watch?v=${VIDEO}&t=1m30s`)).toEqual({ kind: "video", video: VIDEO, start: 90 });
    expect(source(`https://www.youtube.com/watch?v=${VIDEO}&t=1h2m3s`)).toEqual({ kind: "video", video: VIDEO, start: 3723 });
    expect(source(`https://www.youtube.com/embed/${VIDEO}?start=45`)).toEqual({ kind: "video", video: VIDEO, start: 45 });
    expect(source(`https://www.youtube.com/watch?v=${VIDEO}&list=${LIST}&t=20s`)).toEqual({
      kind: "playlist",
      list: LIST,
      video: VIDEO,
      start: 20,
    });
    // Without a video there is nothing for the time to apply to, and nonsense is ignored.
    expect(source(`https://www.youtube.com/playlist?list=${LIST}&t=20`)).toEqual({ kind: "playlist", list: LIST });
    for (const t of ["0", "soon", "-5", "99999999", "1.5"]) {
      expect(source(`https://youtu.be/${VIDEO}?t=${t}`)).toEqual({ kind: "video", video: VIDEO });
    }
  });

  it("accepts the other kinds of list YouTube has", () => {
    for (const list of ["UUSJ4gkVC6NrvII8umztf0Ow", "OLAK5uy_kXbgZhpJ4xpwGxKNmLbPcVyfbmQr0vRqg", `RD${VIDEO}`, "FLSJ4gkVC6NrvII8umztf0Ow"]) {
      expect(source(`https://www.youtube.com/playlist?list=${list}`)).toEqual({ kind: "playlist", list });
    }
    expect(source(`https://www.youtube.com/watch?v=${VIDEO}&list=RD${VIDEO}&start_radio=1`)).toEqual({
      kind: "playlist",
      list: `RD${VIDEO}`,
      video: VIDEO,
    });
  });

  it("explains that a list which belongs to an account cannot be played", () => {
    expect(source("https://www.youtube.com/playlist?list=WL")).toBe("private-list");
    expect(source("https://www.youtube.com/playlist?list=LL")).toBe("private-list");
    expect(source(`https://www.youtube.com/watch?v=${VIDEO}&list=WL&index=2`)).toBe("private-list");
    expect(source(`https://music.youtube.com/playlist?list=LM`)).toBe("private-list");
  });

  it.each([
    ["https://www.youtube.com/"],
    ["https://www.youtube.com/@LofiGirl"],
    ["https://www.youtube.com/results?search_query=lofi"],
    ["https://www.youtube.com/watch"],
    ["https://www.youtube.com/watch?v=tooshort"],
    [`https://www.youtube.com/watch?v=${VIDEO}extra`],
    ["https://www.youtube.com/playlist?list=short"],
    ["https://www.youtube.com/playlist?list=PL<script>alert(1)</script>"],
    ["https://youtu.be/"],
    [`https://www.youtube.com/channel/${VIDEO}`],
    ["https://www.youtube.com/embed/videoseries"],
  ])("finds nothing to play at %s", (text) => {
    expect(source(text)).toBe("nothing-to-play");
  });

  it.each([
    [""],
    ["   "],
    ["lofi beats"],
    [VIDEO], // eleven letters could be any word
    ["https://vimeo.com/123456789"],
    [`https://example.com/watch?v=${VIDEO}&list=${LIST}`],
    [`https://youtube.com.example.org/watch?v=${VIDEO}`],
    [`https://notyoutube.com/watch?v=${VIDEO}`],
    [`javascript:alert('https://youtu.be/${VIDEO}')`],
    [`ftp://youtube.com/watch?v=${VIDEO}`],
    ["https://"],
  ])("does not take %j for a YouTube link", (text) => {
    expect(source(text)).toBe("not-youtube");
  });
});

describe("a source found in storage", () => {
  it("is kept when it has exactly the expected shape", () => {
    const sources: YouTubeSource[] = [
      { kind: "playlist", list: LIST },
      { kind: "playlist", list: LIST, video: VIDEO },
      { kind: "playlist", list: LIST, video: VIDEO, start: 30 },
      { kind: "video", video: VIDEO },
      { kind: "video", video: VIDEO, start: 3600 },
    ];
    for (const stored of sources) expect(sanitizeYouTubeSource(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
  });

  it("loses the parts that are not as expected", () => {
    expect(sanitizeYouTubeSource({ kind: "playlist", list: LIST, video: "nope", start: 30, extra: true })).toEqual({
      kind: "playlist",
      list: LIST,
    });
    expect(sanitizeYouTubeSource({ kind: "video", video: VIDEO, start: -3 })).toEqual({ kind: "video", video: VIDEO });
    expect(sanitizeYouTubeSource({ kind: "video", video: VIDEO, start: 1.5 })).toEqual({ kind: "video", video: VIDEO });
    expect(sanitizeYouTubeSource({ kind: "video", video: VIDEO, list: LIST })).toEqual({ kind: "video", video: VIDEO });
    // YouTube's placeholder for "the whole playlist" looks like a video id, and is not one.
    expect(sanitizeYouTubeSource({ kind: "playlist", list: LIST, video: "videoseries" })).toEqual({ kind: "playlist", list: LIST });
    expect(sanitizeYouTubeSource({ kind: "video", video: "videoseries" })).toBeNull();
  });

  it("is dropped when it could put anything else into the player's address", () => {
    for (const stored of [
      null,
      undefined,
      "playlist",
      [],
      {},
      { kind: "playlist" },
      { kind: "playlist", list: "WL" },
      { kind: "playlist", list: `${LIST}&autoplay=1` },
      { kind: "playlist", list: `${LIST}/../../watch` },
      { kind: "playlist", list: 42 },
      { kind: "video", video: `${VIDEO}?x=1` },
      { kind: "video", video: "../../../evil" },
      { kind: "video" },
      { kind: "channel", video: VIDEO },
    ]) {
      expect(sanitizeYouTubeSource(stored)).toBeNull();
    }
  });

  it("checks a remembered position the same way", () => {
    expect(sanitizePosition({ video: VIDEO, seconds: 125.9 })).toEqual({ video: VIDEO, seconds: 125 });
    expect(sanitizePosition({ video: VIDEO, seconds: 0 })).toEqual({ video: VIDEO, seconds: 0 });
    for (const stored of [null, {}, { video: VIDEO }, { video: VIDEO, seconds: -1 }, { video: VIDEO, seconds: "9" }, { video: "x", seconds: 9 }, { video: VIDEO, seconds: Number.NaN }]) {
      expect(sanitizePosition(stored)).toBeNull();
    }
  });
});

describe("embedUrl", () => {
  const origin = "https://study.example.com";
  const parts = (address: string) => {
    const url = new URL(address);
    return { path: url.origin + url.pathname, query: Object.fromEntries(url.searchParams) };
  };
  const common = { enablejsapi: "1", origin, playsinline: "1", rel: "0" };

  it("plays a playlist from its start", () => {
    expect(parts(embedUrl({ kind: "playlist", list: LIST }, { origin }))).toEqual({
      path: "https://www.youtube.com/embed/videoseries",
      query: { list: LIST, ...common },
    });
  });

  it("enters a playlist at a video, and at a time within it", () => {
    expect(parts(embedUrl({ kind: "playlist", list: LIST, video: VIDEO, start: 20 }, { origin }))).toEqual({
      path: `https://www.youtube.com/embed/${VIDEO}`,
      query: { list: LIST, start: "20", ...common },
    });
  });

  it("plays a single video", () => {
    expect(parts(embedUrl({ kind: "video", video: VIDEO }, { origin }))).toEqual({
      path: `https://www.youtube.com/embed/${VIDEO}`,
      query: common,
    });
    expect(parts(embedUrl({ kind: "video", video: VIDEO, start: 90 }, { origin, autoplay: true })).query).toEqual({
      start: "90",
      ...common,
      autoplay: "1",
    });
  });

  it("continues where playback was left, rather than where the link starts", () => {
    const other = "M7lc1UVf-VE";
    expect(
      parts(embedUrl({ kind: "playlist", list: LIST, video: VIDEO, start: 20 }, { origin, resume: { video: other, seconds: 754 } })),
    ).toEqual({ path: `https://www.youtube.com/embed/${other}`, query: { list: LIST, start: "754", ...common } });

    // At the very start of a video there is no time to pass on.
    expect(parts(embedUrl({ kind: "playlist", list: LIST }, { origin, resume: { video: other, seconds: 0 } }))).toEqual({
      path: `https://www.youtube.com/embed/${other}`,
      query: { list: LIST, ...common },
    });

    expect(parts(embedUrl({ kind: "video", video: VIDEO, start: 20 }, { origin, resume: { video: VIDEO, seconds: 300 } })).query.start).toBe("300");
    // A position in some other video says nothing about this one.
    expect(parts(embedUrl({ kind: "video", video: VIDEO, start: 20 }, { origin, resume: { video: other, seconds: 300 } }))).toEqual({
      path: `https://www.youtube.com/embed/${VIDEO}`,
      query: { start: "20", ...common },
    });
  });

  it("passes this app's address on in a form that survives the journey", () => {
    const address = embedUrl({ kind: "video", video: VIDEO }, { origin: "http://localhost:3000" });
    expect(address).toContain("origin=http%3A%2F%2Flocalhost%3A3000");
  });
});

describe("sourceKey", () => {
  it("is the same for a playlist wherever it is entered", () => {
    expect(sourceKey({ kind: "playlist", list: LIST })).toBe(sourceKey({ kind: "playlist", list: LIST, video: VIDEO, start: 9 }));
    expect(sourceKey({ kind: "playlist", list: LIST })).not.toBe(sourceKey({ kind: "video", video: VIDEO }));
    expect(sourceKey({ kind: "video", video: VIDEO })).toBe(`video:${VIDEO}`);
  });
});

describe("a choice as the database keeps it", () => {
  const playlist: YouTubeSource = { kind: "playlist", list: LIST };
  const video: YouTubeSource = { kind: "video", video: VIDEO };

  it("is the playlist id, or `video:` and the video id", () => {
    expect(toReference(playlist)).toBe(LIST);
    expect(toReference(video)).toBe(`video:${VIDEO}`);
    // Where playback starts is not part of it.
    expect(toReference({ ...playlist, video: VIDEO, start: 90 })).toBe(LIST);
    expect(toReference({ ...video, start: 90 })).toBe(`video:${VIDEO}`);
  });

  it("is read back as the same playlist or video", () => {
    for (const source of [playlist, video]) expect(fromReference(toReference(source))).toEqual(source);
    // The first version of the player stored a video id pasted on its own as a playlist.
    expect(fromReference(VIDEO)).toEqual(video);
  });

  it("is nothing when it is not a playlist or a video", () => {
    for (const value of [null, undefined, 7, {}, "", "WL", "LL", "video:", "video:short", `video:${VIDEO}/../x`, "PL123", "a b c d e f g h"]) {
      expect(fromReference(value)).toBeNull();
    }
  });

  it("is what the API makes of the link that leads to it", () => {
    for (const source of [playlist, video, { ...playlist, video: VIDEO, start: 5 }] as YouTubeSource[]) {
      expect(parseYouTubePlaylistId(canonicalLink(source))).toBe(toReference(source));
      expect(source ? sourceKey(fromReference(parseYouTubePlaylistId(canonicalLink(source))) as YouTubeSource) : null).toBe(
        sourceKey(source),
      );
    }
  });

  it("is refused by the API for anything that cannot be played", () => {
    expect(parseYouTubePlaylistId(`https://www.youtube.com/watch?v=${VIDEO}&list=${LIST}`)).toBe(LIST);
    expect(parseYouTubePlaylistId(`https://youtu.be/${VIDEO}?t=90`)).toBe(`video:${VIDEO}`);
    expect(parseYouTubePlaylistId(LIST)).toBe(LIST);
    for (const input of ["", "https://example.com/music", "https://www.youtube.com/playlist?list=WL", "https://www.youtube.com/feed/library", VIDEO]) {
      expect(parseYouTubePlaylistId(input)).toBeNull();
    }
  });
});
