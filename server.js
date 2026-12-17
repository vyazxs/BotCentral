const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

require("dotenv").config({ path: path.join(__dirname, ".env") });

const PUBLIC_DIR = path.join(__dirname, "public");
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const OWNER_WINDOW_MS = 15 * 60 * 1000;
const OWNER_MAX_ATTEMPTS = 5;
const COOKIE_NAME = "botcentral_session";
const OAUTH_COOKIE_NAME = "botcentral_oauth_state";
const DEFAULT_PRODUCTION_REDIRECT_URI =
  "https://botcentral-6vfp.onrender.com/auth/discord/callback";
const DASHBOARD_SECTIONS = [
  "Overview",
  "Bot Applications",
  "Manage Bots",
  "Users",
  "Developers",
  "Reports",
  "Featured Listings",
  "Premium Management",
  "Announcements",
  "Website Settings",
];

function randomToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest();
}

function parseCookies(header = "") {
  return Object.fromEntries(
    header
      .split(";")
      .map((part) => part.trim().split(/=(.*)/s, 2))
      .filter(([name, value]) => name && value !== undefined)
      .map(([name, value]) => [name, value]),
  );
}

function getClientAddress(request) {
  // Render appends the client address at the right side of this header.
  const forwardedFor = request.headers["x-forwarded-for"];
  if (typeof forwardedFor === "string" && forwardedFor.length < 512) {
    return forwardedFor.split(",").at(-1).trim() || request.socket.remoteAddress || "unknown";
  }
  return request.socket.remoteAddress || "unknown";
}

function createServer({ env = process.env, fetchImpl = fetch } = {}) {
  const sessions = new Map();
  const oauthStates = new Map();
  const ownerAttempts = new Map();
  const isRender = Boolean(env.RENDER_EXTERNAL_URL);
  const isProduction = env.NODE_ENV === "production" || isRender;

  function getDiscordRedirectUri() {
    if (isRender) {
      return new URL("/auth/discord/callback", env.RENDER_EXTERNAL_URL).toString();
    }
    if (isProduction) return env.DISCORD_REDIRECT_URI || DEFAULT_PRODUCTION_REDIRECT_URI;
    return env.DISCORD_REDIRECT_URI || "http://localhost:3000/auth/discord/callback";
  }

  function appendCookie(response, cookie) {
    const current = response.getHeader("Set-Cookie");
    if (!current) response.setHeader("Set-Cookie", cookie);
    else response.setHeader("Set-Cookie", [...(Array.isArray(current) ? current : [current]), cookie]);
  }

  function setSessionCookie(response, token) {
    const secure = isProduction ? "; Secure" : "";
    appendCookie(
      response,
      `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_MS / 1000}${secure}`,
    );
  }

  function clearSessionCookie(response) {
    const secure = isProduction ? "; Secure" : "";
    appendCookie(
      response,
      `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`,
    );
  }

  function setOAuthCookie(response, state) {
    const secure = isProduction ? "; Secure" : "";
    appendCookie(
      response,
      `${OAUTH_COOKIE_NAME}=${state}; HttpOnly; SameSite=Lax; Path=/auth/discord; Max-Age=${OAUTH_STATE_TTL_MS / 1000}${secure}`,
    );
  }

  function clearOAuthCookie(response) {
    const secure = isProduction ? "; Secure" : "";
    appendCookie(
      response,
      `${OAUTH_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/auth/discord; Max-Age=0${secure}`,
    );
  }

  function getSession(request) {
    const token = parseCookies(request.headers.cookie)[COOKIE_NAME];
    if (!token) return null;
    const session = sessions.get(token);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      sessions.delete(token);
      return null;
    }
    return { token, ...session };
  }

  function createSession(response, value) {
    const now = Date.now();
    for (const [token, session] of sessions) {
      if (session.expiresAt <= now) sessions.delete(token);
    }
    const token = randomToken();
    sessions.set(token, { ...value, expiresAt: Date.now() + SESSION_TTL_MS });
    setSessionCookie(response, token);
  }

  function sendJson(response, status, value) {
    response.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(JSON.stringify(value));
  }

  function redirect(response, location) {
    response.writeHead(302, { Location: location, "Cache-Control": "no-store" });
    response.end();
  }

  async function readJson(request) {
    let body = "";
    for await (const chunk of request) {
      body += chunk;
      if (body.length > 4096) throw new Error("Request body too large");
    }
    return JSON.parse(body);
  }

  function requireOwner(request, response) {
    const session = getSession(request);
    if (session?.role === "owner") return session;
    sendJson(response, 401, { error: "Authentication required." });
    return null;
  }

  function beginOwnerAttempt(address) {
    const now = Date.now();
    for (const [key, value] of ownerAttempts) {
      if (value.resetAt <= now) ownerAttempts.delete(key);
    }
    let attempts = ownerAttempts.get(address);
    if (!attempts || attempts.resetAt <= now) {
      attempts = { count: 0, resetAt: now + OWNER_WINDOW_MS };
      ownerAttempts.set(address, attempts);
    }
    if (attempts.count >= OWNER_MAX_ATTEMPTS) return false;
    attempts.count += 1;
    return true;
  }

  async function handle(request, response) {
    const url = new URL(request.url, "http://localhost");
    const pathname = url.pathname;

    if (request.method === "GET" && pathname === "/auth/discord") {
      if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET) {
        return sendJson(response, 503, { error: "Discord sign-in is not configured." });
      }
      const now = Date.now();
      for (const [key, value] of oauthStates) {
        if (value.expiresAt <= now) oauthStates.delete(key);
      }
      if (oauthStates.size >= 5000) {
        return sendJson(response, 503, { error: "Discord sign-in is temporarily unavailable." });
      }
      const state = randomToken();
      const verifier = randomToken();
      const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
      oauthStates.set(state, { verifier, expiresAt: Date.now() + OAUTH_STATE_TTL_MS });
      const authorizeUrl = new URL("https://discord.com/oauth2/authorize");
      authorizeUrl.search = new URLSearchParams({
        client_id: env.DISCORD_CLIENT_ID,
        redirect_uri: getDiscordRedirectUri(),
        response_type: "code",
        scope: "identify",
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
      }).toString();
      setOAuthCookie(response, state);
      return redirect(response, authorizeUrl.toString());
    }

    if (request.method === "GET" && pathname === "/auth/discord/callback") {
      const state = url.searchParams.get("state");
      const code = url.searchParams.get("code");
      const cookieState = parseCookies(request.headers.cookie)[OAUTH_COOKIE_NAME];
      const pending = state && oauthStates.get(state);
      const stateMatches =
        typeof state === "string" &&
        typeof cookieState === "string" &&
        Buffer.byteLength(state) === Buffer.byteLength(cookieState) &&
        crypto.timingSafeEqual(Buffer.from(state), Buffer.from(cookieState));
      clearOAuthCookie(response);
      if (!stateMatches) return redirect(response, "/?auth=failed");
      if (!pending || pending.expiresAt <= Date.now() || !code) {
        oauthStates.delete(state);
        return redirect(response, "/?auth=failed");
      }
      oauthStates.delete(state);
      try {
        const tokenResponse = await fetchImpl("https://discord.com/api/oauth2/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: env.DISCORD_CLIENT_ID,
            client_secret: env.DISCORD_CLIENT_SECRET,
            grant_type: "authorization_code",
            code,
            redirect_uri: getDiscordRedirectUri(),
            code_verifier: pending.verifier,
          }),
        });
        if (!tokenResponse.ok) return redirect(response, "/?auth=failed");
        const tokenData = await tokenResponse.json();
        const userResponse = await fetchImpl("https://discord.com/api/users/@me", {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        if (!userResponse.ok) return redirect(response, "/?auth=failed");
        const user = await userResponse.json();
        if (!user.id || !user.username) return redirect(response, "/?auth=failed");
        createSession(response, {
          role: "user",
          user: { id: user.id, username: user.username, avatar: user.avatar || null },
        });
        return redirect(response, "/?auth=success");
      } catch (error) {
        console.error("Discord OAuth callback failed:", error);
        return redirect(response, "/?auth=failed");
      }
    }

    if (request.method === "GET" && pathname === "/api/auth/me") {
      const session = getSession(request);
      return sendJson(response, 200, {
        authenticated: Boolean(session),
        role: session?.role || null,
        user: session?.user || null,
      });
    }

    if (request.method === "POST" && pathname === "/api/auth/owner") {
      const address = getClientAddress(request);
      if (!beginOwnerAttempt(address)) {
        return sendJson(response, 429, { error: "Unable to sign in. Try again later." });
      }
      let submittedCode;
      try {
        const body = await readJson(request);
        submittedCode = body?.code;
      } catch {
        return sendJson(response, 400, { error: "Unable to sign in." });
      }
      const configuredCode = env.OWNER_LOGIN_CODE;
      const codeIsValid =
        typeof submittedCode === "string" &&
        submittedCode.length > 0 &&
        submittedCode.length <= 256 &&
        typeof configuredCode === "string" &&
        configuredCode.length > 0 &&
        crypto.timingSafeEqual(sha256(submittedCode), sha256(configuredCode));
      if (!codeIsValid) return sendJson(response, 401, { error: "Unable to sign in." });
      createSession(response, { role: "owner", user: null });
      return sendJson(response, 200, { authenticated: true, redirect: "/admin.html" });
    }

    if (request.method === "POST" && pathname === "/api/auth/logout") {
      const session = getSession(request);
      if (session) sessions.delete(session.token);
      clearSessionCookie(response);
      return sendJson(response, 200, { authenticated: false });
    }

    if (pathname.startsWith("/api/owner/")) {
      if (!requireOwner(request, response)) return;
      if (request.method === "GET" && pathname === "/api/owner/dashboard") {
        return sendJson(response, 200, { sections: DASHBOARD_SECTIONS });
      }
      return sendJson(response, 404, { error: "Not found." });
    }

    if (request.method === "GET") {
      if (pathname === "/admin.html" && getSession(request)?.role !== "owner") {
        return redirect(response, "/");
      }
      const files = {
        "/": "index.html",
        "/index.html": "index.html",
        "/admin.html": "admin.html",
        "/styles.css": "styles.css",
        "/admin.css": "admin.css",
        "/app.js": "app.js",
        "/admin.js": "admin.js",
      };
      const file = files[pathname];
      if (file) {
        response.writeHead(200, {
          "Content-Type": file.endsWith(".css")
            ? "text/css; charset=utf-8"
            : file.endsWith(".js")
              ? "text/javascript; charset=utf-8"
              : "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy":
            "default-src 'self'; img-src 'self' https://imglink.cc https://files.catbox.moe https://cdn.discordapp.com; media-src 'self' https://files.catbox.moe; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'",
          "Referrer-Policy": "strict-origin-when-cross-origin",
          "X-Frame-Options": "DENY",
          "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
        });
        return fs.createReadStream(path.join(PUBLIC_DIR, file)).pipe(response);
      }
    }

    sendJson(response, 404, { error: "Not found." });
  }

  const server = http.createServer((request, response) => {
    handle(request, response).catch((error) => {
      console.error("Request handler failed:", error);
      if (!response.headersSent) sendJson(response, 500, { error: "Request failed." });
      else response.destroy();
    });
  });
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => {
    console.log(`BotCentral is listening on port ${port}`);
  });
}

module.exports = { createServer };
