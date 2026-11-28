// Arm the gesture immediately, but wait for startup dialogs and the chat viewport.
export function armFirstVisitWelcome(panel) {
  const key = "time_tavern_hostess_seen";
  const seen = () => {
    try { return localStorage.getItem(key) === "1"; } catch { return false; }
  };
  if (!panel || seen()) return () => {};
  const image = panel.querySelector("img");
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let ready = false, activated = false, loaded = false, displayed = false, visible = false;
  let timer, frame;
  const checkSoon = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(check);
  };
  const viewport = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    checkSoon();
  });
  const changes = new MutationObserver(checkSoon);
  function finish() {
    if (listeners.signal.aborted) return;
    panel.hidden = true;
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    viewport.disconnect();
    changes.disconnect();
    listeners.abort();
  }
  function check() {
    if (!ready || !activated || listeners.signal.aborted) return;
    if (!displayed && seen()) return finish();
    if (!visible || document.hidden || document.querySelector("dialog[open]") ||
        document.body.dataset.mobileInfoOpen === "true" ||
        !document.getElementById("chatCommandMenu").hidden) {
      if (displayed) finish();
      return;
    }
    if (!image.hasAttribute("src")) {
      image.addEventListener("load", () => { loaded = true; checkSoon(); }, options);
      image.addEventListener("error", finish, options);
      image.src = "/assets/img/tavern-hostess.webp";
    }
    if (!loaded || !panel.hidden) return;
    panel.hidden = false;
    displayed = true;
    try { localStorage.setItem(key, "1"); } catch { /* Once per visit without storage. */ }
    const animation = image.getAnimations?.()[0];
    if (animation) animation.finished.then(finish, finish);
    else timer = setTimeout(finish, 2600);
  }
  function activate(event) {
    if (activated || event.ctrlKey || event.altKey || event.metaKey || event.isComposing ||
        ["Shift", "Control", "Alt", "Meta", "Escape"].includes(event.key)) return;
    activated = true;
    viewport.observe(document.getElementById("chatForm"));
    for (const dialog of document.querySelectorAll("dialog")) changes.observe(dialog, { attributes: true, attributeFilter: ["open"] });
    changes.observe(document.body, { attributes: true, attributeFilter: ["data-mobile-info-open", "data-mobile-page"] });
    changes.observe(document.getElementById("chatCommandMenu"), { attributes: true, attributeFilter: ["hidden"] });
    checkSoon();
  }
  document.addEventListener("click", activate, { ...options, capture: true });
  document.addEventListener("keydown", activate, options);
  document.addEventListener("visibilitychange", checkSoon, options);
  return () => { ready = true; checkSoon(); };
}
