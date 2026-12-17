# BotCentral

BotCentral is a lightweight Node.js web app with a custom marketplace sign-in page, Discord OAuth2, and a separate owner-only dashboard. It uses Node.js built-ins and requires Node 18 or newer.

## Run locally

```sh
npm install
cp .env.example .env
# Fill in your private values in .env
npm start
```

Open `http://localhost:3000`. Discord sign-in requires a Discord application and the credentials below. In the Discord Developer Portal, add `http://localhost:3000/auth/discord/callback` to the app's OAuth2 redirect URLs. Owner sign-in is unavailable until `OWNER_LOGIN_CODE` is set.

The local `.env` file is ignored by Git. Never commit it or share its contents. Render does not need a `.env` file: add these values under the service's private environment settings instead.

## Deploy on Render

The `render.yaml` Blueprint configures a Node web service with `npm ci`, `npm start`, and a `/` health check. Commit and push the app files and `render.yaml` to the connected GitHub branch before deploying; Render cannot build files that exist only in the local workspace. The Blueprint asks for `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, and `OWNER_LOGIN_CODE` as private values. On Render, the callback is derived from `RENDER_EXTERNAL_URL`; for this service it is `https://botcentral-6vfp.onrender.com/auth/discord/callback`. Register that exact URL in the Discord Developer Portal. If you connect this Blueprint to an existing Render service, review the proposed service name and settings before applying it.

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `DISCORD_CLIENT_ID` | For Discord sign-in | OAuth2 application client ID from the Discord Developer Portal. |
| `DISCORD_CLIENT_SECRET` | For Discord sign-in | OAuth2 application client secret. Keep it private. |
| `DISCORD_REDIRECT_URI` | Optional | Local/custom-host override. On Render the callback is derived from `RENDER_EXTERNAL_URL`, so this service uses `https://botcentral-6vfp.onrender.com/auth/discord/callback`. |
| `OWNER_LOGIN_CODE` | For owner sign-in | Private owner access code. Set it in Render's private environment settings; never put it in frontend files or commit it. |
| `NODE_ENV` | No | Set to `production` on deployment to enable the session cookie's `Secure` flag. |
| `PORT` | No | HTTP port; defaults to `3000`. |

For Discord OAuth, add the exact callback URL to the application's OAuth2 redirect URLs. The app requests the `identify` scope only. OAuth state is single-use, authorization uses PKCE, and the exchanged Discord token is not stored in the browser or session.

## Authentication and dashboard scope

Discord sign-in and owner access are separate flows. Sessions use random, `HttpOnly`, `SameSite=Lax` cookies and are kept in server memory for up to eight hours. Owner access attempts are rate-limited per client address in a 15-minute window. On Render, the rate limiter uses the rightmost address appended to `X-Forwarded-For` by the deployment proxy. For a multi-instance deployment, use a shared session store and shared rate-limit store before scaling beyond one instance.

The admin console and its API require an owner session. This repository did not contain marketplace services, a database, or existing marketplace functionality, so the dashboard provides the requested protected sections and honest empty states rather than fabricated records or nonfunctional management controls. Connecting those sections to real marketplace data requires adding those services.

## Tests

```sh
npm test
```
