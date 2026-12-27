# PulseVisual

A responsive real-time private messenger starter built with Express, Socket.IO and SQLite.

## Features
- Account registration and login with bcrypt password hashing
- JWT-based sessions
- User discovery by username or display name
- Private real-time messaging
- Responsive mobile and desktop interface
- Basic online presence

## Run locally
1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and set a long random `JWT_SECRET`.
4. Run `npm start`.
5. Open http://localhost:3000.

## Deployment
Create a Node web service from this repository. Build command: `npm install`. Start command: `npm start`. Set `JWT_SECRET` to a secure random value.

**Storage note:** SQLite is stored on the service filesystem. On hosting plans with ephemeral filesystems, the database can be lost when the service restarts or redeploys. Use a persistent disk or migrate to managed PostgreSQL before relying on it for real accounts and message history.

## Current scope
This is the first working MVP, not feature parity with Telegram. Group chats, channels, media uploads, voice/video calls, push notifications, end-to-end encryption, account recovery and moderation tools are not implemented yet. Do not use it for sensitive conversations.
