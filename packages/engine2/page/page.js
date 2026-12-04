// The script of sous2 serve's page. It reads its page again each second and swaps each part marked
// data-live whose HTML changed, keeping open what the reader opened and the place they read at. It
// sends what the buttons and the box ask for as JSON, and shows what the command answered.

const main = document.getElementById("live");
const box = document.getElementById("box");
const note = document.getElementById("note");
let last = "";

/**
 * The element the reader looks at, in a live part: the innermost one that holds the top of the
 * window, or else the first one whose top is in the window. It never takes an element below the
 * window: lines added above that element move it, and the reader would move with it.
 */
function anchor() {
  let holding;
  let first;
  for (const element of document.querySelectorAll("[data-live] [id]")) {
    const { top, bottom } = element.getBoundingClientRect();
    if (top <= 0 && bottom > 0) holding = { id: element.id, top };
    else if (!first && top > 0 && top < window.innerHeight) first = { id: element.id, top };
  }
  return holding ?? first;
}

/** Swaps the live parts that changed, keeping open details and the place in the page. */
function swap(next) {
  const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 40;
  const place = anchor();
  const open = new Set([...document.querySelectorAll("details[open][id]")].map((details) => details.id));
  let changed = false;
  for (const part of document.querySelectorAll("[data-live]")) {
    const fresh = next.getElementById(part.id);
    if (!fresh || fresh.outerHTML === part.outerHTML) continue;
    for (const details of fresh.querySelectorAll("details[id]")) if (open.has(details.id)) details.open = true;
    part.replaceWith(document.importNode(fresh, true));
    changed = true;
  }
  const nextMain = next.getElementById("live");
  if (nextMain && main.dataset.status !== nextMain.dataset.status) main.dataset.status = nextMain.dataset.status ?? "";
  document.title = next.title;
  if (!changed) return;
  if (atBottom && window.scrollY > 0) window.scrollTo(0, document.documentElement.scrollHeight);
  else if (place) {
    const again = document.getElementById(place.id);
    if (again) window.scrollBy(0, again.getBoundingClientRect().top - place.top);
  }
}

/** Reads the page again and swaps what changed. A failed read waits for the next one. */
async function refresh() {
  try {
    const response = await fetch(location.pathname, { cache: "no-store" });
    if (!response.ok) return;
    const html = await response.text();
    if (html === last) return;
    last = html;
    swap(new DOMParser().parseFromString(html, "text/html"));
  } catch {
    // The server is gone or busy. The next read tries again.
  }
}

async function loop() {
  if (!document.hidden) await refresh();
  setTimeout(loop, 1000);
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});

/** Shows what a command answered under the box. */
function say(text, error) {
  if (!note) return;
  note.textContent = text.replace(/^sous2: /, "");
  note.classList.toggle("error", Boolean(error));
}

/** Posts an action of the run, as the command of the same name, and gives whether it worked. */
async function post(act, body) {
  try {
    const response = await fetch(`/runs/${encodeURIComponent(main.dataset.run)}/${act}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const answer = await response.json();
    say(answer.code === 0 ? answer.out : answer.err || answer.out, answer.code !== 0);
    return answer.code === 0;
  } catch {
    say("The server did not answer. Is sous2 serve still running?", true);
    return false;
  } finally {
    refresh();
  }
}

/** Points the box at a member and puts the cursor in it. */
function aim(member, placeholder) {
  if (!box) return;
  box.elements.member.value = member;
  box.elements.text.placeholder = placeholder;
  box.elements.text.focus();
}

document.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-act]");
  if (!button) return;
  const { act, member } = button.dataset;
  if (act === "send-back") return aim(member, `What should ${member} change? This goes to ${member}.`);
  if (act === "answer") return aim(member, `Your answer to ${member}.`);
  if (act === "stop" && !confirm("Stop this run? The sessions are kept, and Resume goes on from where they were.")) return;
  button.disabled = true;
  await post(act, member ? { member } : {});
  button.disabled = false;
});

if (box) {
  box.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = box.elements.text.value;
    if (!text.trim()) return;
    const send = box.querySelector("button[type=submit]");
    send.disabled = true;
    const member = box.elements.member.value;
    if (await post("tell", member ? { member, text } : { text })) box.elements.text.value = "";
    send.disabled = false;
  });
  box.elements.text.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) box.requestSubmit();
  });
}

loop();
