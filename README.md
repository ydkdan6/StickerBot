# StickerBot

A WhatsApp bot that converts videos into animated stickers with sound.

StickerBot uses **Open-WA** to interact with WhatsApp and **FFmpeg** to process video and audio. The goal is to let you turn a video into a sound sticker directly from your WhatsApp chat.

## ✨ How It Works

1. Send a video to your WhatsApp Message Yourself chat.
2. Reply to the video with `.audio`.
3. StickerBot retrieves the original video.
4. FFmpeg prepares the video and extracts its audio.
5. The bot generates and sends the animated sound sticker back to the chat.

## 🛠️ Built With

- [Node.js](https://nodejs.org/) – JavaScript runtime.
- [TypeScript](https://www.typescriptlang.org/) – Application development.
- [Open-WA](https://github.com/open-wa/wa-automate-nodejs) – WhatsApp Web automation.
- [FFmpeg](https://ffmpeg.org/) – Video and audio processing.
- [Next.js](https://nextjs.org/) – Project web interface.

## 🚀 Getting Started

### Prerequisites

Make sure you have installed:

- Node.js
- pnpm
- FFmpeg

Verify your installations:

```bash
node -v
pnpm -v
ffmpeg -version
```

### 1. Clone the repository

```bash
git clone https://github.com/ydkdan6/StickerBot.git
cd StickerBot
```

### 2. Install dependencies

```bash
pnpm install
```

### 3. Configure environment variables

Create an empty `.env` file in the project root:

### NOTE: Make sure to install these two packages via POWERSHELL

1. Zstd :- Installation command: winget install --id Meta.Zstandard --exact

2. FFmpeg :- Installation command: winget install Gyan.FFmpeg

After Installation, close and reopen POWERSHELL and run these commands to check if it was installed correctly:
FOr Zstd:  where.exe zstd.exe
FOr FFmpeg: ffmpeg -versio

ReOpen VSCode or any other IDE you are using. 

### 4. Start the bot

```bash
npm bot
```

Open-WA will launch a WhatsApp browser session. Scan the QR code with the WhatsApp account you want to connect.

Keep the session data directory safe so you can reuse your authenticated session.

## 🧪 Testing

Run the bot processor tests:

```bash
npm test:bot
```

##Development

Start the Next.js development server:

```bash
npm dev
```

Build the application:

```bash
npm build
```

Start the production web application:

```bash
npm start
```

## ⚙️ Configuration

The bot uses the following configuration:

FFmpeg must be installed and accessible from your system PATH.

## ⚠️ Important Notes

- Open-WA uses WhatsApp Web automation and is not an official WhatsApp API.
- Unofficial automation may be affected by WhatsApp changes and may carry account restrictions.
- Never commit `.env` or authentication files.
- Sound sticker playback may depend on WhatsApp client compatibility.

## 📌 Project Status

This project is under development. Features and compatibility may change as the implementation evolves.

## 👨‍💻 Author

Built by [Daniel Eneojo Godwin](https://github.com/ydkdan6).

[GitHub Repository](https://github.com/ydkdan6/StickerBot)
