
/** Year · Movie, Show or Anime, under a poster. */
export const factsOf = (i: { type: "movie" | "series"; id?: string; year?: string }) =>
  [i.year?.slice(0, 4), i.id?.startsWith("kitsu:") ? "Anime" : i.type === "movie" ? "Movie" : "Show"].filter(Boolean).join(" · ");
