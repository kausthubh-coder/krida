import { useCallback } from "react";
import { useNavigate } from "react-router";
import { useMutation } from "convex/react";
import { toast } from "sonner";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useAuthed } from "./session";
import { useParty } from "./party";
import type { Meta, Video } from "./cinemeta";
import { episodeTitle } from "./cinemeta";

export type Media = {
  type: "movie" | "series";
  imdbId: string;
  videoId: string;
  season?: number;
  episode?: number;
  name: string;
  episodeTitle?: string;
  poster?: string;
  background?: string;
  logo?: string;
  year?: string;
  ref?: { imdbId: string; season?: number; episode?: number };
};

export function mediaFor(meta: Meta, video?: Video): Media {
  return {
    type: meta.type,
    imdbId: meta.id,
    videoId: video ? video.id : meta.id,
    season: video?.season,
    episode: video?.episode,
    name: meta.name,
    episodeTitle: video ? episodeTitle(video) : undefined,
    ref: video?.imdb_id ? { imdbId: video.imdb_id, season: video.imdbSeason, episode: video.imdbEpisode } : undefined,
    poster: meta.poster,
    background: meta.background,
    logo: meta.logo,
    year: meta.releaseInfo ?? meta.year,
  };
}

export function errorMessage(error: unknown, fallback: string) {
  if (error instanceof ConvexError) return (error.data as { message?: string })?.message ?? fallback;
  return fallback;
}

/**
 * Start watching. Inside a party, Play switches what the party is watching, asking first if someone
 * is mid-watch; outside one, it opens a room just for you (which a friend can still join).
 */
export function usePlay() {
  const { token } = useAuthed();
  const party = useParty();
  const navigate = useNavigate();
  const create = useMutation(api.rooms.create);
  const requestSwitch = useMutation(api.rooms.requestSwitch);
  const playNow = useMutation(api.rooms.playNow);

  return useCallback(
    async (media: Media, options: { startAt?: number; sourceIndex?: number } = {}) => {
      const startAt = options.startAt && options.startAt > 5 ? options.startAt : 0;
      try {
        if (party) {
          // A specific source is a deliberate choice: just do it.
          if (options.sourceIndex !== undefined)
            await playNow({ token, roomId: party._id, media, startAt, sourceIndex: options.sourceIndex });
          else await requestSwitch({ token, roomId: party._id, media, startAt });
          navigate(`/watch/${party._id}`);
        } else {
          const roomId = await create({ token, media, startAt, sourceIndex: options.sourceIndex });
          navigate(`/watch/${roomId}`);
        }
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't start playback. Try again."));
      }
    },
    [token, party, create, requestSwitch, playNow, navigate],
  );
}

/** Start a watch party, empty or with something already picked, and invite people to it. */
export function useStartParty() {
  const { token } = useAuthed();
  const navigate = useNavigate();
  const createParty = useMutation(api.rooms.createParty);
  return useCallback(
    async (inviteIds: Id<"profiles">[], media?: Media, startAt?: number) => {
      try {
        const roomId = await createParty({ token, inviteIds, media, startAt: startAt && startAt > 5 ? startAt : 0 });
        navigate(`/watch/${roomId}`);
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't start the party. Try again."));
      }
    },
    [token, createParty, navigate],
  );
}

/** "Watch after this" in the party you're in: the one thing lined up after the current title. */
export function useWatchAfter() {
  const { token } = useAuthed();
  const party = useParty();
  const setNext = useMutation(api.rooms.setNext);
  return useCallback(
    async (media: Media, roomId?: Id<"rooms">) => {
      const target = roomId ?? party?._id;
      if (!target) return;
      try {
        await setNext({ token, roomId: target, media });
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't line that up"));
      }
    },
    [token, party, setNext],
  );
}
