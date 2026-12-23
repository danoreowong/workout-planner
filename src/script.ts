// The only script on the site. Every page works without it: it makes saving happen in place, and searches Hevy's exercises while someone types.
// No backticks or ${} in here, because it's all one string.
export const SCRIPT = String.raw`(() => {
  const find = (selector, within = document) => within.querySelector(selector);
  const notices = find("#notices");
  let timer;
  const clear = () => notices.replaceChildren();
  // Good news goes by itself, unless someone is reading or about to tap it.
  function wait() {
    clearTimeout(timer);
    if (find("[data-brief]", notices)) timer = setTimeout(() => notices.matches(":hover, :focus-within") ? wait() : clear(), 6000);
  }
  function say(text) {
    const notice = document.createElement("div"), words = document.createElement("p"), close = document.createElement("button");
    notice.className = "notice"; words.textContent = text; close.type = "button"; close.ariaLabel = "Dismiss"; close.textContent = "×";
    notice.append(words, close);
    notices.replaceChildren(notice);
    wait();
  }
  wait();
  // So reloading the page doesn't bring the same message back.
  const here = new URL(location.href);
  if (here.searchParams.has("notice")) { here.searchParams.delete("notice"); history.replaceState(null, "", here); }

  // Swaps in the page the server answered with, and keeps the person where they were.
  function show(next, url, came, row) {
    const from = scrollY, moved = url.pathname !== location.pathname, place = () => row ? document.getElementById(row)?.getBoundingClientRect().top : undefined, before = place();
    for (const part of ["header", "main", "footer"]) find(part).replaceWith(find(part, next));
    document.title = next.title;
    history.replaceState(null, "", url.pathname + url.search);
    const wrong = find("[aria-invalid]"), about = find('#notices a[href^="#"]', next), result = came.hash ? document.getElementById(came.hash.slice(1)) : null;
    // A box that's wrong says so itself.
    if (wrong) clear(); else notices.replaceChildren(...find("#notices", next).childNodes);
    wait();
    scrollTo(0, moved ? 0 : from);
    // The exercise just saved stays under the thumb, even if something above it came or went.
    if (before !== undefined && place() !== undefined) scrollBy(0, place() - Math.max(before, 16));
    const target = wrong?.closest("li") ?? (about ? document.getElementById(about.hash.slice(1)) : row ? null : result);
    target?.scrollIntoView({ block: "start" });
    const focus = wrong ? wrong : row && find("#" + row + " summary");
    focus?.focus({ preventScroll: true });
  }

  document.addEventListener("submit", async event => {
    const form = event.target, pressed = event.submitter;
    if (!form.matches("[data-live]")) return;
    event.preventDefault();
    if (form.ariaBusy === "true") return;
    const data = new URLSearchParams(new FormData(form)), row = pressed?.closest("li[id]")?.id ?? document.activeElement?.closest("li[id]")?.id;
    if (pressed?.name) data.append(pressed.name, pressed.value);
    // Pressing Enter in a box counts as that exercise's own Save button.
    const button = pressed?.hidden ? find("#" + (row ?? "none") + " button[value=save]") : pressed, label = button?.textContent;
    form.ariaBusy = "true";
    if (button) button.textContent = button.dataset.busy ?? "One moment…";
    try {
      const response = await fetch(form.action, { method: "POST", body: data }), url = new URL(response.url);
      const next = new DOMParser().parseFromString(await response.text(), "text/html");
      if (!find("main", next)) throw new Error("not a page");
      url.searchParams.delete("notice");
      if (!response.redirected && data.get("event")) url.searchParams.set("event", data.get("event"));
      show(next, url, new URL(form.action), row);
    } catch {
      form.ariaBusy = "false";
      if (button) button.textContent = label;
      say("That didn't get through. Check your connection, then try again.");
    }
  });

  let names = null;
  const exercises = () => names ??= fetch("/exercises").then(response => response.json()).catch(() => { names = null; return []; });
  const parts = text => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const close = input => { const list = input.nextElementSibling; list.hidden = true; input.ariaExpanded = "false"; input.removeAttribute("aria-activedescendant"); };
  const choose = (input, option) => { input.value = option.textContent; close(input); };

  async function suggest(input) {
    const typed = parts(input.value), kind = input.dataset.exercises, all = await exercises(), list = input.nextElementSibling;
    if (input !== document.activeElement) return;
    const fits = typed.length ? all.filter(([title, kinds]) => (!kind || kinds.split(" ").includes(kind)) && typed.every(word => parts(title).some(part => part.startsWith(word)))) : [];
    fits.sort(([a], [b]) => a.length - b.length);
    list.replaceChildren(...fits.slice(0, 6).map(([title], i) => {
      const option = document.createElement("li");
      option.role = "option"; option.id = list.id + "-" + i; option.textContent = title; option.ariaSelected = "false";
      return option;
    }));
    close(input);
    if (fits.length) { list.hidden = false; input.ariaExpanded = "true"; }
  }

  // Asked for as soon as an exercise is opened, so it's usually there before anyone types.
  document.addEventListener("toggle", event => {
    const opened = event.target;
    if (!opened.matches?.(".lift[open]") || !opened.isConnected) return;
    exercises();
    opened.scrollIntoView({ block: "nearest" });
  }, true);
  document.addEventListener("input", event => { if (event.target.matches("[data-exercises]")) suggest(event.target); });
  // A moment later, or the page would move just as someone taps Save underneath.
  document.addEventListener("focusout", event => { if (event.target.matches?.("[data-exercises]")) setTimeout(() => { if (event.target !== document.activeElement) close(event.target); }, 250); });
  document.addEventListener("focusin", event => { if (event.target.matches?.(".boxes input")) event.target.select(); });
  document.addEventListener("pointerdown", event => {
    if (!event.target.closest?.("#notices") && find("[data-brief]", notices)) clear();
    const option = event.target.closest?.("[role=option]");
    if (option) { event.preventDefault(); choose(option.parentElement.previousElementSibling, option); }
  });
  // After the tap has done its work: a link has to be there to be followed.
  notices.addEventListener("click", event => { if (event.target.closest("a, button")) setTimeout(clear); });
  document.addEventListener("keydown", event => {
    const input = event.target;
    if (!input.matches?.("[data-exercises]") || input.ariaExpanded !== "true") return;
    const options = [...input.nextElementSibling.children], now = options.findIndex(option => option.ariaSelected === "true");
    if (event.key === "Escape") { event.preventDefault(); close(input); }
    else if (event.key === "Enter" && now >= 0) { event.preventDefault(); choose(input, options[now]); }
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = (now + (event.key === "ArrowDown" ? 1 : now < 0 ? 0 : -1) + options.length) % options.length;
      options.forEach((option, i) => { option.ariaSelected = String(i === next); });
      input.setAttribute("aria-activedescendant", options[next].id);
    }
  });
})();
`;
