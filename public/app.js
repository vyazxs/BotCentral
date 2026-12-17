const intro = document.querySelector("#intro");
const landing = document.querySelector("#landing");
const introAudio = document.querySelector("#intro-audio");
const skipIntro = document.querySelector("#skip-intro");
const soundButton = document.querySelector("#toggle-intro-sound");
const soundLabel = document.querySelector("#intro-sound-label");
const ownerToggle = document.querySelector("#toggle-owner");
const ownerForm = document.querySelector("#owner-panel");
const ownerCode = document.querySelector("#owner-code");
const ownerError = document.querySelector("#owner-error");
const passwordToggle = document.querySelector("#toggle-password");
const authMessage = document.querySelector("#auth-message");
const INTRO_DURATION_MS = 8000;
let introTimer;
let introFinished = false;

function revealLanding() {
  if (introFinished || !landing.hidden) return;
  introFinished = true;
  window.clearTimeout(introTimer);
  introAudio.pause();
  introAudio.currentTime = 0;
  landing.hidden = false;
  intro.classList.add("is-leaving");
  window.setTimeout(() => intro.remove(), 900);
  try {
    sessionStorage.setItem("botcentral-intro-seen", "1");
  } catch {}
}

function setSoundState(isPlaying) {
  soundButton.setAttribute("aria-pressed", String(isPlaying));
  soundButton.setAttribute("aria-label", isPlaying ? "Mute intro music" : "Play intro music");
  soundLabel.textContent = isPlaying ? "Sound on" : "Play sound";
}

async function playIntroMusic() {
  try {
    await introAudio.play();
    setSoundState(true);
  } catch (error) {
    setSoundState(false);
    if (error.name !== "NotAllowedError") {
      soundLabel.textContent = "Music unavailable";
      soundButton.disabled = true;
    }
  }
}

soundButton.addEventListener("click", () => {
  if (introAudio.paused) playIntroMusic();
  else {
    introAudio.pause();
    setSoundState(false);
  }
});
introAudio.addEventListener("ended", () => setSoundState(false));

let alreadySeen = false;
try {
  alreadySeen = sessionStorage.getItem("botcentral-intro-seen") === "1";
} catch {}
if (alreadySeen || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
  revealLanding();
} else {
  window.setTimeout(() => intro.classList.add("is-idle"), 1600);
  introTimer = window.setTimeout(revealLanding, INTRO_DURATION_MS);
  introAudio.volume = 0.38;
  playIntroMusic();
}
skipIntro.addEventListener("click", revealLanding);

ownerToggle.addEventListener("click", () => {
  const isOpening = ownerToggle.getAttribute("aria-expanded") !== "true";
  ownerToggle.setAttribute("aria-expanded", String(isOpening));
  ownerToggle.querySelector(".more-label").textContent = isOpening ? "Owner Login" : "View more options";
  ownerForm.classList.toggle("is-open", isOpening);
  ownerForm.setAttribute("aria-hidden", String(!isOpening));
  ownerForm.inert = !isOpening;
  ownerError.textContent = "";
  if (isOpening) ownerCode.focus();
});

passwordToggle.addEventListener("click", () => {
  const showing = ownerCode.type === "password";
  ownerCode.type = showing ? "text" : "password";
  passwordToggle.textContent = showing ? "Hide" : "Show";
  passwordToggle.setAttribute("aria-label", showing ? "Hide access code" : "Show access code");
  passwordToggle.setAttribute("aria-pressed", String(showing));
});

ownerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  ownerError.textContent = "";
  const submitButton = ownerForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    const response = await fetch("/api/auth/owner", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: ownerCode.value }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Unable to sign in.");
    window.location.assign(result.redirect);
  } catch (error) {
    ownerError.textContent = error.message || "Unable to sign in.";
    ownerCode.value = "";
    ownerCode.focus();
  } finally {
    submitButton.disabled = false;
  }
});

const authStatus = new URLSearchParams(window.location.search).get("auth");
if (authStatus === "failed") authMessage.textContent = "Discord sign-in could not be completed. Please try again.";
if (authStatus === "success") authMessage.textContent = "You’re signed in with Discord.";
if (authStatus) window.history.replaceState({}, "", window.location.pathname);

fetch("/api/auth/me")
  .then((response) => response.json())
  .then((session) => {
    if (session.role === "owner") window.location.replace("/admin.html");
  })
  .catch(() => {});
