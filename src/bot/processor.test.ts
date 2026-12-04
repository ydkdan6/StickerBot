import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import { test } from "node:test";
import { createMessageHandler, type StickerClient } from "./processor.js";

// Fake ffmpeg steps: skip real ffmpeg, just copy the file.
const fakeFfmpeg = async (input: string, output: string) => {
  await copyFile(input, output);
};
const fakes = { compress: fakeFfmpeg, extract: fakeFfmpeg };

function mockClient(videoDataUrl = "data:video/mp4;base64,AA==") {
  const sentTexts: string[] = [];
  const stickers: Array<{ chatId: string; path: string; audio: boolean }> = [];
  const client: StickerClient = {
    decryptMedia: async () => videoDataUrl,
    getMessageById: async () => ({ mimetype: "video/mp4", type: "video" }),
    sendSticker: async (chatId, input, options) => {
      stickers.push({ chatId, path: input, audio: !!options?.audio });
    },
    sendText: async (_chatId, text) => {
      sentTexts.push(text);
    },
  };
  return { client, sentTexts, stickers };
}

test("sends one playable sound sticker for a direct reply to a video", async () => {
  const { client, stickers } = mockClient();
  const handler = createMessageHandler(client, fakes);

  await handler({
    id: "command-1",
    from: "123@c.us",
    body: ".AuDiO",
    quotedMsg: { id: "video-1", type: "video", mimetype: "video/mp4" },
  });

  assert.equal(stickers.length, 1);
  assert.equal(stickers[0].chatId, "123@c.us");
  assert.equal(stickers[0].audio, true);
  assert.equal(
    existsSync(stickers[0].path),
    false,
    "temporary video is removed",
  );
});

test("rejects commands that do not quote a video", async () => {
  const { client, sentTexts, stickers } = mockClient();
  await createMessageHandler(
    client,
    fakes,
  )({
    id: "command-2",
    from: "123@c.us",
    body: ".audio",
    quotedMsg: { type: "image", mimetype: "image/jpeg" },
  });

  assert.deepEqual(sentTexts, ["Please reply to a video with .audio"]);
  assert.equal(stickers.length, 0);
});

test("rejects videos larger than five mebibytes", async () => {
  const video = Buffer.alloc(5 * 1024 * 1024 + 1).toString("base64");
  const { client, sentTexts, stickers } = mockClient(
    `data:video/mp4;base64,${video}`,
  );
  await createMessageHandler(
    client,
    fakes,
  )({
    id: "command-3",
    from: "123@c.us",
    body: ".audio",
    quotedMsg: { id: "video-2", type: "video", mimetype: "video/mp4" },
  });

  assert.deepEqual(sentTexts, ["Video exceeds the 5 MB limit."]);
  assert.equal(stickers.length, 0);
});

test("falls back to the original video and open-wa audio when ffmpeg fails", async () => {
  const { client, stickers } = mockClient();
  const failing = async () => {
    throw new Error("ffmpeg failed");
  };
  const handler = createMessageHandler(client, {
    compress: failing,
    extract: failing,
  });

  await handler({
    id: "command-fallback",
    from: "123@c.us",
    body: ".audio",
    quotedMsg: { id: "video-fb", type: "video", mimetype: "video/mp4" },
  });

  assert.equal(stickers.length, 1, "sticker is still sent");
  assert.equal(stickers[0].audio, true);
});

test("limits each sender to three requests per minute and resets the window", async () => {
  let currentTime = 100_000;
  const { client, sentTexts, stickers } = mockClient();
  const handler = createMessageHandler(client, {
    now: () => currentTime,
    ...fakes,
  });
  const command = (sender: string, id: string) => ({
    id,
    from: sender,
    body: ".audio",
    quotedMsg: { id: `video-${id}`, type: "video", mimetype: "video/mp4" },
  });

  await handler(command("123@c.us", "rate-1"));
  await handler(command("123@c.us", "rate-2"));
  await handler(command("123@c.us", "rate-3"));
  await handler(command("123@c.us", "rate-4"));
  await handler(command("123@c.us", "rate-5"));

  assert.equal(stickers.length, 3);
  assert.deepEqual(sentTexts, [
    "You're sending requests too quickly. Please wait a minute before trying again.",
  ]);

  await handler(command("456@c.us", "rate-other-sender"));
  assert.equal(stickers.length, 4, "rate limits are isolated per sender");

  currentTime += 60_001;
  await handler(command("123@c.us", "rate-window-reset"));
  assert.equal(stickers.length, 5, "sender can request again after the window");
});

test("warns a sender who starts another conversion before the current one finishes", async () => {
  const { client, sentTexts, stickers } = mockClient();
  let finishDecrypt: ((dataUrl: string) => void) | undefined;
  let notifyDecryptStarted!: () => void;
  const decryptStarted = new Promise<void>((resolve) => {
    notifyDecryptStarted = resolve;
  });
  client.decryptMedia = async () => {
    notifyDecryptStarted();
    return new Promise((resolve) => {
      finishDecrypt = resolve;
    });
  };
  const handler = createMessageHandler(client, fakes);
  const command = (id: string) => ({
    id,
    from: "123@c.us",
    body: ".audio",
    quotedMsg: { id: `video-${id}`, type: "video", mimetype: "video/mp4" },
  });

  const firstConversion = handler(command("single-video-1"));
  await decryptStarted;
  await handler(command("single-video-2"));

  assert.deepEqual(sentTexts, [
    "Please send one video at a time. Wait for the current conversion to finish before sending another.",
  ]);
  assert.equal(stickers.length, 0);

  assert.equal(typeof finishDecrypt, "function");
  finishDecrypt?.("data:video/mp4;base64,AA==");
  await firstConversion;
  assert.equal(stickers.length, 1);
});

test("ignores own and group messages and deduplicates commands", async () => {
  const { client, stickers, sentTexts } = mockClient();
  const handler = createMessageHandler(client, fakes);
  const command = {
    id: "command-4",
    from: "123@c.us",
    body: ".audio",
    quotedMsg: { id: "video-3", type: "video", mimetype: "video/mp4" },
  };

  await handler({ ...command, fromMe: true });
  await handler({ ...command, from: "group@g.us", isGroupMsg: true });
  await handler(command);
  await handler(command);

  assert.equal(stickers.length, 1);
  assert.deepEqual(sentTexts, []);
});
