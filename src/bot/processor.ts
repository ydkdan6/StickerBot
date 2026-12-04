import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

const MAX_VIDEO_BYTES = 5 * 1024 * 1024;
const DUPLICATE_CACHE_LIMIT = 2_000;
const RATE_LIMIT_MAX_REQUESTS = 3;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_SENDERS = 5_000;
const RATE_LIMIT_MESSAGE =
  "You're sending requests too quickly. Please wait a minute before trying again.";
const ACTIVE_REQUEST_MESSAGE =
  "Please send one video at a time. Wait for the current conversion to finish before sending another.";
const VIDEO_EXTENSIONS: Record<string, string> = {
  "video/mp4": ".mp4",
  "video/3gpp": ".3gp",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "video/x-matroska": ".mkv",
};

interface WhatsAppMessage {
  id?: string | { _serialized?: string };
  body?: string;
  from?: string;
  fromMe?: boolean;
  isGroupMsg?: boolean;
  quotedMsg?: unknown;
  quotedMsgObj?: unknown;
}

interface QuotedVideo {
  mimetype?: string;
  type?: string;
  isMedia?: boolean;
  id?: string;
}

export interface StickerClient {
  decryptMedia(message: unknown): Promise<string>;
  getMessageById(messageId: string): Promise<unknown>;
  sendSticker(
    chatId: string,
    input: string,
    job?: {
      audio?: boolean | string;
      author?: string;
      pack?: string;
    },
  ): Promise<unknown>;
  sendText(chatId: string, text: string): Promise<unknown>;
}

type FfmpegStep = (inputPath: string, outputPath: string) => Promise<void>;

function getMessageId(message: WhatsAppMessage): string | undefined {
  if (typeof message.id === "string") return message.id;
  return message.id?._serialized;
}

function isVideo(message: QuotedVideo): boolean {
  return (
    message.mimetype?.toLowerCase().startsWith("video/") === true ||
    message.type?.toLowerCase() === "video"
  );
}

// Mono Ogg Opus lets open-wa skip its slow in-browser audio conversion.
const extractAudio: FfmpegStep = async (inputPath, outputPath) => {
  await run("ffmpeg", [
    "-i",
    inputPath,
    "-t",
    "5",
    "-vn",
    "-ac",
    "1",
    "-ar",
    "48000",
    "-c:a",
    "libopus",
    "-b:a",
    "32k",
    "-y",
    outputPath,
  ]);
};

const compressWithFfmpeg: FfmpegStep = async (inputPath, outputPath) => {
  await run("ffmpeg", [
    "-i",
    inputPath,
    "-t",
    "5",
    "-vf",
    "scale=512:-2,fps=8",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-crf",
    "32",
    "-an",
    "-movflags",
    "+faststart",
    "-y",
    outputPath,
  ]);
};

interface SenderRateWindow {
  timestamps: number[];
  lastNoticeAt?: number;
}

export function createMessageHandler(
  client: StickerClient,
  options: {
    now?: () => number;
    compress?: FfmpegStep;
    extract?: FfmpegStep;
  } = {},
) {
  const processedIds = new Set<string>();
  const senderRateWindows = new Map<string, SenderRateWindow>();
  const activeSenders = new Set<string>();
  const now = options.now ?? Date.now;
  const compress = options.compress ?? compressWithFfmpeg;
  const extract = options.extract ?? extractAudio;

  return async (rawMessage: WhatsAppMessage): Promise<void> => {
    const message = rawMessage;
    if (message.fromMe || message.isGroupMsg || !message.from) return;
    if (message.body?.trim().toLowerCase() !== ".audio") return;

    const messageId = getMessageId(message);
    if (messageId && processedIds.has(messageId)) return;
    if (messageId) {
      processedIds.add(messageId);
      if (processedIds.size > DUPLICATE_CACHE_LIMIT) {
        const oldestId = processedIds.values().next().value;
        if (oldestId) processedIds.delete(oldestId);
      }
    }

    const currentTime = now();
    for (const [sender, window] of senderRateWindows) {
      window.timestamps = window.timestamps.filter(
        (timestamp) => currentTime - timestamp < RATE_LIMIT_WINDOW_MS,
      );
      if (
        window.timestamps.length === 0 &&
        (window.lastNoticeAt === undefined ||
          currentTime - window.lastNoticeAt >= RATE_LIMIT_WINDOW_MS)
      ) {
        senderRateWindows.delete(sender);
      }
    }

    let senderWindow = senderRateWindows.get(message.from);
    if (!senderWindow) {
      while (senderRateWindows.size >= RATE_LIMIT_MAX_SENDERS) {
        const oldestSender = senderRateWindows.keys().next().value;
        if (!oldestSender) break;
        senderRateWindows.delete(oldestSender);
      }
      senderWindow = { timestamps: [] };
      senderRateWindows.set(message.from, senderWindow);
    }

    if (senderWindow.timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
      if (
        senderWindow.lastNoticeAt === undefined ||
        currentTime - senderWindow.lastNoticeAt >= RATE_LIMIT_WINDOW_MS
      ) {
        senderWindow.lastNoticeAt = currentTime;
        await client.sendText(message.from, RATE_LIMIT_MESSAGE);
      }
      return;
    }

    senderWindow.timestamps.push(currentTime);

    const quoted = (message.quotedMsg ?? message.quotedMsgObj) as
      | QuotedVideo
      | undefined;
    if (!quoted || !isVideo(quoted)) {
      await client.sendText(
        message.from,
        "Please reply to a video with .audio",
      );
      return;
    }

    if (activeSenders.has(message.from)) {
      await client.sendText(message.from, ACTIVE_REQUEST_MESSAGE);
      return;
    }
    activeSenders.add(message.from);

    const quotedId = getMessageId(quoted);
    let workDirectory: string | undefined;
    const t0 = Date.now();
    const lap = (label: string) =>
      console.info(`[timing] ${label}: ${Date.now() - t0}ms`);

    try {
      const originalVideo = quotedId
        ? await client.getMessageById(quotedId)
        : quoted;
      lap("getMessageById");

      const videoDataUrl = await client.decryptMedia(originalVideo);
      lap("decryptMedia");

      const base64 = videoDataUrl.slice(videoDataUrl.indexOf(",") + 1);
      const video = Buffer.from(base64, "base64");
      lap(`decoded (${(video.byteLength / 1024).toFixed(0)} KB)`);

      if (video.byteLength > MAX_VIDEO_BYTES) {
        await client.sendText(message.from, "Video exceeds the 5 MB limit.");
        return;
      }
      if (video.byteLength === 0) {
        throw new Error("The replied-to video was empty.");
      }

      const extension =
        VIDEO_EXTENSIONS[quoted.mimetype?.toLowerCase() ?? ""] ?? ".mp4";
      workDirectory = await mkdtemp(path.join(os.tmpdir(), "stickersound-"));
      const videoPath = path.join(workDirectory, `source${extension}`);
      await writeFile(videoPath, video, { flag: "wx", mode: 0o600 });
      lap("wrote temp file");

      // Run both ffmpeg steps at once. If either fails, fall back to the
      // original video / open-wa's own audio extraction.
      const smallPath = path.join(workDirectory, "small.mp4");
      const audioPath = path.join(workDirectory, "sound.ogg");
      const [videoResult, audioResult] = await Promise.allSettled([
        compress(videoPath, smallPath),
        extract(videoPath, audioPath),
      ]);

      if (videoResult.status === "rejected") {
        console.warn("Video pre-compression failed:", videoResult.reason);
      }
      if (audioResult.status === "rejected") {
        console.warn("Audio extraction failed:", audioResult.reason);
      }

      const stickerInput =
        videoResult.status === "fulfilled" ? smallPath : videoPath;
      const audioInput: boolean | string =
        audioResult.status === "fulfilled" ? audioPath : true;
      lap("ffmpeg prep");

      await client.sendSticker(message.from, stickerInput, {
        audio: audioInput,
        author: "StickerSound Bot",
        pack: "Sound Stickers",
      });
      lap("sendSticker (convert + upload)");
    } catch (error) {
      console.error("StickerSound job failed:", error);
      try {
        await client.sendText(
          message.from,
          "Sorry, I couldn't create a sound sticker from that video.",
        );
      } catch (replyError) {
        console.error("Could not send the processing error reply:", replyError);
      }
    } finally {
      if (workDirectory) {
        await rm(workDirectory, { recursive: true, force: true }).catch(
          (error) => {
            console.error("Could not clean up temporary sticker files:", error);
          },
        );
      }
      activeSenders.delete(message.from);
    }
  };
}
