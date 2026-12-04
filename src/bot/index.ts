import { create, ev } from "@open-wa/wa-automate";
import { createMessageHandler, type StickerClient } from "./processor.js";

const sessionId = process.env.WA_SESSION_ID?.trim() || "stickersound-bot";

async function startBot(): Promise<void> {
  console.info(`Starting StickerSound Bot session: ${sessionId}`);

  ev.on("session.connection.disconnected", ({ details }) => {
    console.warn("WhatsApp disconnected; open-wa will manage reconnection.", details?.reason);
  });
  ev.on("session.connection.reconnecting", () => {
    console.info("WhatsApp connection is recovering.");
  });
  ev.on("session.connection.reconnected", () => {
    console.info("WhatsApp connection restored.");
  });
  ev.on("error", ({ scope, error, fatal }) => {
    console.error(`open-wa ${fatal ? "fatal " : ""}error in ${scope}:`, error);
  });

  const options = {
    sessionId,
    sessionDataPath: process.env.WA_SESSION_DATA_PATH?.trim() || "./.wa-session",
    headless: false,
  };
  let client: Awaited<ReturnType<typeof create>> | undefined;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      client = await create(options);
      break;
    } catch (error) {
      console.error(`WhatsApp startup attempt ${attempt} failed:`, error);
      if (attempt === 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, Math.min(1_000 * 2 ** (attempt - 1), 30_000)));
    }
  }

  if (!client) throw new Error("WhatsApp client could not be created.");
  client.onMessage(createMessageHandler(client as unknown as StickerClient));
  console.info("StickerSound Bot is listening for .audio replies in private chats.");
}

startBot().catch((error: unknown) => {
  console.error("StickerSound Bot could not start:", error);
  process.exitCode = 1;
});
