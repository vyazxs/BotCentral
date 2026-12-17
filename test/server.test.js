const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { test } = require("node:test");
const { createServer } = require("../server");

async function withServer(options, callback) {
  const server = createServer(options);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

test("Discord OAuth uses state and PKCE, then creates a Discord user session", async () => {
  const env = {
    DISCORD_CLIENT_ID: "test-client",
    DISCORD_CLIENT_SECRET: "test-secret",
    DISCORD_REDIRECT_URI: "http://localhost/callback",
  };
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith("/oauth2/token")) {
      return new Response(JSON.stringify({ access_token: "discord-access-token" }), { status: 200 });
    }
    return new Response(JSON.stringify({ id: "123", username: "botcentral-user" }), { status: 200 });
  };

  await withServer({ env, fetchImpl }, async (baseUrl) => {
    const start = await fetch(`${baseUrl}/auth/discord`, { redirect: "manual" });
    assert.equal(start.status, 302);
    const authorize = new URL(start.headers.get("location"));
    assert.equal(authorize.origin, "https://discord.com");
    assert.equal(authorize.searchParams.get("scope"), "identify");
    assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
    assert.equal(authorize.searchParams.get("redirect_uri"), env.DISCORD_REDIRECT_URI);
    const oauthCookie = start.headers.get("set-cookie").split(";")[0];

    const unboundCallback = await fetch(
      `${baseUrl}/auth/discord/callback?state=${authorize.searchParams.get("state")}&code=auth-code`,
      { redirect: "manual" },
    );
    assert.equal(unboundCallback.headers.get("location"), "/?auth=failed");
    assert.equal(requests.length, 0);

    const callback = await fetch(
      `${baseUrl}/auth/discord/callback?state=${authorize.searchParams.get("state")}&code=auth-code`,
      { redirect: "manual", headers: { Cookie: oauthCookie } },
    );
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get("location"), "/?auth=success");
    const cookies = callback.headers.get("set-cookie");
    assert.match(cookies, /HttpOnly/);
    assert.match(cookies, /SameSite=Lax/);
    const cookie = cookies.match(/botcentral_session=[^;,]+/)[0];
    assert.match(cookies, /botcentral_oauth_state=;[^,]+Max-Age=0/);

    const tokenBody = new URLSearchParams(requests[0].options.body);
    const verifierHash = crypto.createHash("sha256").update(tokenBody.get("code_verifier")).digest("base64url");
    assert.equal(verifierHash, authorize.searchParams.get("code_challenge"));
    assert.equal(tokenBody.get("code"), "auth-code");

    const session = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie } });
    assert.deepEqual(await session.json(), {
      authenticated: true,
      role: "user",
      user: { id: "123", username: "botcentral-user", avatar: null },
    });

    const replay = await fetch(
      `${baseUrl}/auth/discord/callback?state=${authorize.searchParams.get("state")}&code=auth-code`,
      { redirect: "manual", headers: { Cookie: oauthCookie } },
    );
    assert.equal(replay.headers.get("location"), "/?auth=failed");
    assert.equal(requests.length, 2);
  });
});

test("Render OAuth callback ignores a stale localhost redirect setting", async () => {
  const env = {
    NODE_ENV: "production",
    RENDER_EXTERNAL_URL: "https://botcentral-6vfp.onrender.com",
    DISCORD_CLIENT_ID: "test-client",
    DISCORD_CLIENT_SECRET: "test-secret",
    DISCORD_REDIRECT_URI: "http://localhost:3000/auth/discord/callback",
  };
  await withServer({ env }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/auth/discord`, { redirect: "manual" });
    const authorize = new URL(response.headers.get("location"));
    assert.equal(
      authorize.searchParams.get("redirect_uri"),
      "https://botcentral-6vfp.onrender.com/auth/discord/callback",
    );
    assert.match(response.headers.get("set-cookie"), /; Secure/);
  });
});

test("owner dashboard API requires an owner session and logout clears it", async () => {
  await withServer({ env: { OWNER_LOGIN_CODE: "private-test-code" } }, async (baseUrl) => {
    const denied = await fetch(`${baseUrl}/api/owner/dashboard`);
    assert.equal(denied.status, 401);
    assert.deepEqual(await denied.json(), { error: "Authentication required." });

    const login = await fetch(`${baseUrl}/api/auth/owner`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "private-test-code" }),
    });
    assert.equal(login.status, 200);
    assert.deepEqual(await login.json(), { authenticated: true, redirect: "/admin.html" });
    const cookie = login.headers.get("set-cookie").split(";")[0];

    const dashboard = await fetch(`${baseUrl}/api/owner/dashboard`, { headers: { Cookie: cookie } });
    assert.equal(dashboard.status, 200);
    assert.deepEqual((await dashboard.json()).sections, [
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
    ]);

    const logout = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: { Cookie: cookie },
    });
    assert.equal(logout.status, 200);
    const afterLogout = await fetch(`${baseUrl}/api/owner/dashboard`, { headers: { Cookie: cookie } });
    assert.equal(afterLogout.status, 401);
  });
});

test("owner code errors are generic and repeated guesses are rate limited", async () => {
  await withServer({ env: { OWNER_LOGIN_CODE: "private-test-code" } }, async (baseUrl) => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await fetch(`${baseUrl}/api/auth/owner`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "wrong-code" }),
      });
      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), { error: "Unable to sign in." });
    }
    const limited = await fetch(`${baseUrl}/api/auth/owner`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "private-test-code" }),
    });
    assert.equal(limited.status, 429);
    assert.doesNotMatch(JSON.stringify(await limited.json()), /private-test-code/);
  });
});

test("static pages include the mobile landing and protected dashboard shell", async () => {
  await withServer({ env: { OWNER_LOGIN_CODE: "private-test-code" } }, async (baseUrl) => {
    const [landing, deniedDashboard, dashboardStyles] = await Promise.all([
      fetch(baseUrl),
      fetch(`${baseUrl}/admin.html`, { redirect: "manual" }),
      fetch(`${baseUrl}/admin.css`),
    ]);
    assert.equal(landing.status, 200);
    const landingHtml = await landing.text();
    assert.match(landingHtml, /Sign in with Discord/);
    assert.match(landingHtml, /Welcome/);
    assert.match(landingHtml, /https:\/\/imglink\.cc\/cdn\/4Fm3Z1bLOo\.jpeg/);
    assert.match(landingHtml, /https:\/\/imglink\.cc\/cdn\/wqz-VPUyKw\.png/);
    assert.match(landingHtml, /https:\/\/files\.catbox\.moe\/h0fq7p\.mp3/);
    assert.match(landing.headers.get("content-security-policy"), /img-src[^;]*https:\/\/imglink\.cc/);
    assert.match(landing.headers.get("content-security-policy"), /media-src[^;]*https:\/\/files\.catbox\.moe/);
    assert.equal(deniedDashboard.status, 302);
    assert.equal(deniedDashboard.headers.get("location"), "/");
    assert.equal(dashboardStyles.status, 200);
    assert.match(dashboardStyles.headers.get("content-type"), /text\/css/);
    const login = await fetch(`${baseUrl}/api/auth/owner`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "private-test-code" }),
    });
    const cookie = login.headers.get("set-cookie").match(/botcentral_session=[^;,]+/)[0];
    const dashboard = await fetch(`${baseUrl}/admin.html`, { headers: { Cookie: cookie } });
    assert.match(await dashboard.text(), /admin-nav/);
  });
});
