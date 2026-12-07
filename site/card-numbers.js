/* Temporary review helper: stamps a numbered badge on every VISIBLE card
   (in reading/DOM order) so cards can be referenced in review, e.g.
   "card 4 on index". Numbers are recomputed whenever the view changes.
   Remove the <script src="card-numbers.js"> tag to switch it off. */
(function () {
  var CARD_SELECTOR = ".card, .ws-card, .kpi-card, .role-card";

  var style = document.createElement("style");
  style.textContent =
    ".card, .ws-card, .kpi-card, .role-card{position:relative}" +
    ".card-num{position:absolute;top:-9px;left:-9px;z-index:50;" +
    "min-width:22px;height:22px;padding:0 6px;border-radius:11px;" +
    "display:flex;align-items:center;justify-content:center;" +
    "background:#c2410c;color:#fff;font:700 12px/1 system-ui,sans-serif;" +
    "box-shadow:0 0 0 2px var(--surface-page,#fff);pointer-events:none;}";
  document.head.appendChild(style);

  var observer;
  var scheduled = false;

  function visible(el) {
    return el.offsetParent !== null || el.getClientRects().length > 0;
  }

  function stamp() {
    scheduled = false;
    observer.disconnect();                        // don't react to our own edits
    var old = document.querySelectorAll(".card-num");
    for (var j = 0; j < old.length; j++) old[j].remove();

    var cards = document.querySelectorAll(CARD_SELECTOR);
    var n = 0;
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      if (!visible(c)) continue;
      // only number outer cards; buttons/cards nested inside a card are skipped
      if (c.parentElement && c.parentElement.closest(CARD_SELECTOR)) continue;
      var b = document.createElement("span");
      b.className = "card-num";
      b.setAttribute("aria-hidden", "true");
      b.textContent = String(++n);
      c.insertBefore(b, c.firstChild);
    }
    observe();
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(stamp);
  }

  function observe() {
    observer.observe(document.body, {
      childList: true, subtree: true,
      attributes: true, attributeFilter: ["class", "hidden", "style", "open"]
    });
  }

  observer = new MutationObserver(schedule);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", schedule);
  } else {
    schedule();
  }
  window.addEventListener("load", schedule);
  window.addEventListener("resize", schedule);
})();
