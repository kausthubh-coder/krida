// Runs in an isolated content world. Only report UI events, never profile data.
(() => {
  const emit = value => window.webkit.messageHandlers.kridaUI.postMessage(value);
  // A completed document can still be an empty shell while the site starts.
  // Signal only that an interactive frame is on screen. No page data is sent.
  const ready = new MutationObserver(checkFrame);
  function checkFrame() {
    if (!document.body?.querySelector("button, a[href], input, video")) return;
    ready.disconnect();
    requestAnimationFrame(() => requestAnimationFrame(() => emit("ready")));
  }
  ready.observe(document.documentElement, {subtree:true, childList:true});
  setTimeout(() => ready.disconnect(), 5000);
  checkFrame();

  let last;
  const update = () => {
    const player = document.documentElement.hasAttribute("data-player");
    const playing = player && Array.from(document.querySelectorAll("video")).some(v => !v.paused && !v.ended);
    const state = playing ? "playing" : player ? "paused" : "browsing";
    if (last !== state) emit(last = state);
  };
  new MutationObserver(update).observe(document.documentElement, {attributes:true, attributeFilter:["data-player"]});
  ["playing","pause","ended","emptied"].forEach(event => document.addEventListener(event, update, true));
  document.addEventListener("click", event => {
    if (event.isTrusted && event.target.closest?.("button, a[href]")) emit("tap");
  }, true);
  update();
})();

// Krida does not expose an episode URL. Reveal the selected row after the
// profile gate resolves. Leave Play and party controls entirely to the viewer.
function revealKridaEpisode(season, number) {
  const path = location.pathname;
  if (!path.startsWith("/title/series/")) return;
  const target = "Play S" + season + " E" + number + ",";
  const watcher = new MutationObserver(reveal);
  const stop = () => {
    watcher.disconnect();
    clearTimeout(timeout);
  };
  const timeout = setTimeout(stop, 120000);
  function reveal() {
    if (location.pathname !== path) return stop();
    const panel = document.querySelector('section[aria-labelledby="episodes-heading"]');
    if (!panel) return;
    const button = panel.querySelector('button[aria-label^="' + target + '"]');
    if (button) {
      stop();
      requestAnimationFrame(() => {
        button.scrollIntoView({block: "center"});
        button.focus({preventScroll: true});
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
          button.animate([{opacity: 1}, {opacity: 0.45}, {opacity: 1}], {duration: 600});
        }
      });
      return;
    }
    const tabs = label => Array.from(panel.querySelectorAll('[aria-label="' + label + '"] button[role="tab"]'));
    const option = tabs("Seasons").find(tab => tab.textContent.trim() === "Season " + season);
    if (option && option.getAttribute("aria-selected") !== "true") {
      option.click();
      return;
    }
    const range = tabs("Episode ranges").find(tab => {
      const [first, last] = tab.textContent.split("–").map(Number);
      return first <= number && last >= number;
    });
    if (range && range.getAttribute("aria-selected") !== "true") range.click();
  }
  watcher.observe(document.documentElement, {subtree: true, childList: true, attributes: true, attributeFilter: ["aria-selected"]});
  reveal();
}

// The site has no party page. Only open the panel that offers party controls.
// A "Join" or "Ask to join" action never has aria-controls and must stay manual.
function revealKridaParty() {
  const watcher = new MutationObserver(reveal);
  const timeout = setTimeout(stop, 120000);
  function stop() {
    clearTimeout(timeout);
    watcher.disconnect();
  }
  function reveal() {
    if (location.pathname !== "/") return stop();
    const button = document.querySelector('nav button[aria-controls="party-panel"]');
    if (!button) return;
    stop();
    if (button.getAttribute("aria-expanded") === "false") button.click();
  }
  watcher.observe(document.documentElement, {subtree: true, childList: true});
  reveal();
}
