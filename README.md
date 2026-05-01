# 🍑💦 GoonShare

A fast, **peer-to-peer file sharing** web app built with Next.js, WebRTC, and Pusher. Share files directly between browsers — no uploads to a server, no size limits on your end.

---

## ✨ Features

- **P2P Transfer** — Files go directly between browsers using WebRTC (no server storage)
- **Folder Support** — Drag & drop entire folders; they're zipped automatically before sending
- **Large File Support** — Files over 500MB are split into chunks and reassembled on the receiver's end
- **Password Protection** — Optional password to restrict who can receive your files
- **QR Code Sharing** — Generate a QR code for easy mobile sharing
- **Share Code** — Short alphanumeric code for quick manual entry
- **Progress Tracking** — Real-time progress bar for both sender and receiver

---

## 🛠️ Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | Next.js 16 (App Router) |
| Language | TypeScript |
| Styling | Tailwind CSS v4 |
| Signaling | Pusher (WebSocket) |
| P2P Transfer | WebRTC Data Channels |
| Compression | JSZip (DEFLATE) |
| QR Code | `qrcode` library |

---

## 🚀 Getting Started

### Prerequisites

- Node.js 18+
- A [Pusher](https://pusher.com) account (free tier works)

### 1. Clone the repo

```bash
git clone https://github.com/sweetylearner-max/GoonShare.git
cd GoonShare
```

### 2. Install dependencies

```bash
npm install
```

### 3. Set up environment variables

Create a `.env.local` file in the root:

```env
PUSHER_APP_ID=your_app_id
PUSHER_KEY=your_key
PUSHER_SECRET=your_secret
PUSHER_CLUSTER=your_cluster

NEXT_PUBLIC_PUSHER_KEY=your_key
NEXT_PUBLIC_PUSHER_CLUSTER=your_cluster
```

> Get these from your [Pusher Dashboard](https://dashboard.pusher.com) → Create App → App Keys

### 4. Run the dev server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## 📁 Project Structure

```
src/
├── app/
│   ├── page.tsx              # Sender UI
│   ├── receive/
│   │   └── page.tsx          # Receiver UI
│   └── api/
│       └── signaling/
│           └── route.ts      # Pusher signaling API
├── components/
│   ├── FileUpload.tsx        # Drag & drop file picker
│   ├── PasswordInput.tsx     # Optional password field
│   ├── ProgressBar.tsx       # Transfer progress UI
│   ├── QRCode.tsx            # QR code generator
│   └── NotificationToast.tsx # Toast notifications
└── lib/
    ├── webrtc.ts             # WebRTC connection logic
    ├── socket.ts             # Pusher client wrapper
    ├── pusher-client.ts      # Pusher client init
    ├── pusher-server.ts      # Pusher server init
    └── utils.ts              # Helpers (formatBytes, share URL, etc.)
```

---

## 🔄 How It Works

1. **Sender** selects files → app creates a session via Pusher signaling
2. A **share code** and **link** are generated (file metadata is encoded in the URL)
3. **Receiver** opens the link → joins the session via Pusher
4. Pusher facilitates **WebRTC handshake** (offer/answer/ICE candidates)
5. Once P2P connection is established, files transfer **directly** between browsers
6. Multiple files / folders are zipped via JSZip before transfer
7. Files >500MB are split into 500MB parts and reassembled on the receiver's side

---

## 📦 Available Scripts

```bash
npm run dev      # Start development server
npm run build    # Build for production
npm run start    # Start production server
npm run lint     # Run ESLint
```

---

## ⚠️ Notes

- The signaling server uses **in-memory session storage** — sessions are lost on serverless cold starts. For production, use [Vercel KV](https://vercel.com/storage/kv) or [Upstash Redis](https://upstash.com).
- Both sender and receiver must **keep their browser tabs open** during transfer.
- WebRTC works best on the same network or with a reliable STUN server. TURN servers are not configured (you can add them in `webrtc.ts` → `rtcConfig` for better NAT traversal).

---

## 🌐 Deployment

This app is optimized for  **Vercel**:

```bash
npm run build
vercel deploy
```

Make sure to add all Pusher environment variables in your Vercel project settings.

---

## 📄 License

MIT
