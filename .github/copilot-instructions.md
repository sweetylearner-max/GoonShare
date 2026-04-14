# GoonShare - Copilot Instructions

## Project Overview
GoonShare is a browser-based peer-to-peer file sharing application built with Next.js. Files are transferred directly between browsers using WebRTC - no server storage.

## Tech Stack
- **Framework**: Next.js 14+ with App Router
- **Language**: TypeScript
- **Styling**: TailwindCSS
- **Signaling**: Socket.io
- **P2P**: WebRTC DataChannels
- **QR Codes**: qrcode library

## Project Structure
```
/src
  /app
    /page.tsx          - Main upload page
    /receive/page.tsx  - Receive file page
    /api/socket/route.ts - Socket.io handler
  /components
    /FileUpload.tsx
    /ProgressBar.tsx
    /QRCode.tsx
    /PasswordInput.tsx
  /lib
    /webrtc.ts         - WebRTC connection handling
    /socket.ts         - Socket.io client
    /utils.ts          - Utility functions
  /types
    /index.ts          - TypeScript interfaces
```

## Key Features
- Direct P2P file transfer via WebRTC
- Optional password protection for links
- QR code generation for mobile sharing
- Progress tracking for transfers
- Clean, minimal UI

## Development Guidelines
- Use TypeScript strict mode
- Components should be client-side ('use client') for WebRTC/Socket functionality
- Keep the signaling server minimal - only for connection establishment
- Files are never stored on the server
