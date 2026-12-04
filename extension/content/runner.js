/**
 * Content script: DOM actions on LinkedIn pages.
 * Background sends { type: "outreach:cmd", cmd, payload } and awaits a result.
 */
(() => {
  if (window.__outreachRunnerInstalled) return;
  window.__outreachRunnerInstalled = true;

  let aborted = false;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function throwIfAborted() {
    if (aborted) throw new Error("STOPPED by user");
    const { relayAbort } = await chrome.storage.local.get("relayAbort");
    if (relayAbort) {
      aborted = true;
      throw new Error("STOPPED by user");
    }
  }

  function visible(el) {
    if (!el) return false;
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function qsAll(sel, root = document) {
    return [...root.querySelectorAll(sel)];
  }

  function firstVisible(selectors, root = document) {
    for (const sel of selectors) {
      for (const el of qsAll(sel, root)) {
        if (visible(el)) return el;
      }
    }
    return null;
  }

  function cleanUrl(u) {
    const m = String(u || "").match(/linkedin\.com\/in\/([^/?#]+)/i);
    return m ? `https://www.linkedin.com/in/${m[1]}/` : null;
  }

  function clickEl(el) {
    if (!el) return false;
    el.scrollIntoView({ block: "center", behavior: "instant" });
    el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    el.click();
    return true;
  }

  async function collectLinks(scrolls = 4) {
    const links = {};
    const order = [];
    for (let i = 0; i < scrolls; i++) {
      const anchors = qsAll("a[href*='/in/']").filter((a) => {
        if (a.closest("header, nav")) return false;
        return !!cleanUrl(a.href);
      });
      for (const a of anchors) {
        const u = cleanUrl(a.href);
        if (!u) continue;
        const name = (a.innerText || "").trim().split("\n")[0] || "";
        if (!(u in links)) {
          links[u] = name;
          order.push(u);
        } else if (name && !links[u]) {
          links[u] = name;
        }
      }
      const last = anchors[anchors.length - 1];
      if (last) last.scrollIntoView({ block: "end" });
      await sleep(1500 + Math.random() * 1500);
    }
    return { links, order };
  }

  function getName() {
    const h1 = document.querySelector("main h1");
    return h1 ? h1.innerText.trim().split("\n")[0] : "";
  }

  function topCardText() {
    const main = document.querySelector("main");
    if (!main) return "";
    return (main.innerText || "").slice(0, 1200);
  }

  function inviteSentToast() {
    return qsAll("[role='alert'], [role='status'], .artdeco-toast-item").some((el) =>
      (el.innerText || "").toLowerCase().includes("invitation sent")
    );
  }

  async function pressEscape() {
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true })
    );
    await sleep(300);
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /**
   * LinkedIn compose uses <p> paragraphs. Soft breaks (Shift+Enter / <br>)
   * often collapse into one block when sent — so we insert real paragraphs.
   */
  async function typeInto(box, text) {
    await throwIfAborted();
    box.focus();
    clickEl(box);
    await sleep(200);

    const lines = String(text).replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    const html = lines
      .map((line) => {
        const t = escapeHtml(line);
        // Empty line → blank paragraph (spacing between greeting / body / resume)
        return `<p>${t.length ? t : "<br>"}</p>`;
      })
      .join("");

    // Clear existing draft, then insert structured HTML LinkedIn understands
    document.execCommand("selectAll", false, null);
    const inserted = document.execCommand("insertHTML", false, html);

    if (!inserted || !(box.innerText || "").trim()) {
      // Fallback: paragraph-by-paragraph typing
      document.execCommand("selectAll", false, null);
      document.execCommand("delete", false, null);
      for (let i = 0; i < lines.length; i++) {
        await throwIfAborted();
        if (lines[i]) document.execCommand("insertText", false, lines[i]);
        if (i < lines.length - 1) {
          // Enter = new <p> in LinkedIn's contenteditable (not Shift+Enter)
          const ok = document.execCommand("insertParagraph", false, null);
          if (!ok) document.execCommand("insertHTML", false, "<p><br></p>");
        }
        await sleep(30 + Math.random() * 50);
      }
    }

    box.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true }));
    box.dispatchEvent(new Event("change", { bubbles: true }));
    await sleep(150);
  }

  async function clearBox(box) {
    box.focus();
    document.execCommand("selectAll");
    document.execCommand("delete");
    await sleep(200);
  }

  function findMessageBox() {
    return firstVisible([
      "div.msg-form__contenteditable[contenteditable='true']",
      "div[role='textbox'][contenteditable='true']",
      ".msg-form__contenteditable",
    ]);
  }

  function findSendMessageBtn() {
    return firstVisible([
      "button.msg-form__send-button",
      "button[aria-label*='Send']:not([aria-label*='without'])",
      "button.msg-form__send-btn",
    ]);
  }

  /** Find compose URL or click in-page Message. Does not navigate away via location.href. */
  async function prepareMessageOpen() {
    const compose = qsAll("main a[href*='messaging/compose']").find(visible);
    if (compose) {
      const url = new URL(compose.href, location.origin);
      url.searchParams.delete("interop");
      return { mode: "navigate", url: url.toString() };
    }
    const labeled = qsAll("main button, main a").find(
      (el) =>
        visible(el) &&
        (/^message$/i.test((el.innerText || "").trim()) ||
          (/message/i.test(el.getAttribute("aria-label") || "") &&
            !/messaging\/compose/i.test(el.getAttribute("href") || "")))
    );
    if (labeled) {
      clickEl(labeled);
      await sleep(1200);
      for (let i = 0; i < 20; i++) {
        if (findMessageBox()) return { mode: "ready" };
        await sleep(300);
      }
      return { mode: "failed", note: "no message box found" };
    }
    return { mode: "failed", note: "no Message button found" };
  }

  async function waitForMessageBox() {
    for (let i = 0; i < 25; i++) {
      if (findMessageBox()) return true;
      await sleep(300);
    }
    return false;
  }

  function threadSenders() {
    const names = new Set();
    qsAll(".msg-s-message-group__name, .msg-s-message-group__profile-link").forEach((el) => {
      const t = (el.innerText || "").trim();
      if (t) names.add(t);
    });
    return [...names];
  }

  async function waitForLoad(timeout = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (document.readyState === "complete") {
        await sleep(800);
        return;
      }
      await sleep(200);
    }
  }

  async function navigate(url) {
    if (location.href.split("#")[0] === url.split("#")[0]) {
      await sleep(500);
      return { ok: true, url: location.href };
    }
    location.href = url;
    await waitForLoad();
    return { ok: true, url: location.href };
  }

  function hasPending() {
    const top = topCardText();
    if (/\bPending\b/.test(top)) return true;
    return qsAll("main button, main a, main [role='button']").some((el) => {
      const label = `${el.getAttribute("aria-label") || ""} ${el.innerText || ""}`;
      return visible(el) && /pending/i.test(label);
    });
  }

  function isFirstDegree() {
    return /\b1st\b/.test(topCardText());
  }

  function findSendInvite() {
    return firstVisible([
      "button[aria-label='Send without a note']",
      "button[aria-label='Send invitation']",
      "[role='dialog'] button",
      "button",
    ]);
  }

  function pickSendInvite() {
    const candidates = qsAll(
      "button, a[role='button'], [role='button'], [role='dialog'] button, [role='dialog'] a"
    );
    const texts = [
      /^send without a note$/i,
      /^send invitation$/i,
      /^send now$/i,
      /^send$/i,
    ];
    for (const re of texts) {
      const hit = candidates.find(
        (el) =>
          visible(el) &&
          (re.test((el.innerText || "").trim()) ||
            re.test((el.getAttribute("aria-label") || "").trim()))
      );
      if (hit) return hit;
    }
    return null;
  }

  /** Assumes background already navigated to custom-invite URL. */
  async function connectOnInvitePage(live) {
    await sleep(800);

    if (document.querySelector("input[type='email']")) {
      await pressEscape();
      return { status: "failed", note: "asks for their email to connect" };
    }

    if (hasPending() || inviteSentToast()) {
      return {
        status: "requested",
        note: live
          ? "sent immediately (no confirm dialog)"
          : "WARNING: invite already sent — UI has no dry-run confirm step",
      };
    }

    const send = pickSendInvite();
    if (!send) {
      await pressEscape();
      return { status: "failed", note: "invite dialog not recognised" };
    }

    if (!live) {
      await pressEscape();
      return { status: null, note: "dry-run: would click Send without a note" };
    }

    clickEl(send);
    await sleep(1500);
    return { status: "requested", note: "clicked Send without a note" };
  }

  /** Type + send. Caller must ensure compose UI is already open. */
  async function sendMessage({ text, live }) {
    await throwIfAborted();
    const ready = await waitForMessageBox();
    if (!ready) return { ok: false, note: "no message box found" };
    const box = findMessageBox();
    if (!box) return { ok: false, note: "no message box found" };
    await typeInto(box, text);
    await throwIfAborted();
    await sleep(800 + Math.random() * 700);
    if (!live) {
      await sleep(1000);
      await clearBox(box);
      return { ok: true, note: "dry-run OK" };
    }
    await throwIfAborted();
    const send = findSendMessageBtn();
    if (!send) return { ok: false, note: "send button missing" };
    clickEl(send);
    await sleep(2500);
    const box2 = findMessageBox();
    const still = box2 && (box2.innerText || "").includes(String(text).slice(0, 15));
    return { ok: !still, note: still ? "send failed" : "sent" };
  }

  async function readMainText() {
    const main = document.querySelector("main");
    return main ? main.innerText || "" : "";
  }

  const handlers = {
    async ping() {
      return { ok: true, href: location.href };
    },
    async navigate({ url }) {
      return navigate(url);
    },
    async collectLinks({ scrolls }) {
      return collectLinks(scrolls || 4);
    },
    async profileMeta() {
      return {
        name: getName(),
        top: topCardText(),
        pending: hasPending(),
        firstDegree: isFirstDegree(),
        href: location.href,
      };
    },
    async connectInvite({ live }) {
      return connectOnInvitePage(!!live);
    },
    async sendMessage(payload) {
      return sendMessage(payload);
    },
    async threadSenders() {
      return { senders: threadSenders() };
    },
    async prepareMessageOpen() {
      return prepareMessageOpen();
    },
    async waitForMessageBox() {
      return { ok: await waitForMessageBox(), senders: threadSenders() };
    },
    async openThread() {
      const prep = await prepareMessageOpen();
      if (prep.mode === "navigate") return prep;
      if (prep.mode === "ready") return { mode: "ready", senders: threadSenders() };
      return { mode: "failed", note: prep.note || "failed", senders: [] };
    },
    async readMainText() {
      return { text: await readMainText() };
    },
    async sleep({ ms }) {
      await sleep(ms || 1000);
      return { ok: true };
    },
  };

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg) return;
    if (msg.type === "outreach:abort") {
      aborted = true;
      sendResponse({ ok: true });
      return;
    }
    if (msg.type !== "outreach:cmd") return;
    const fn = handlers[msg.cmd];
    if (!fn) {
      sendResponse({ ok: false, error: `unknown cmd ${msg.cmd}` });
      return;
    }
    fn(msg.payload || {})
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) }));
    return true; // async
  });
})();
