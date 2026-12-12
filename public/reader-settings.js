// Loaded as a module. Private stats never enter server-rendered HTML or browser storage.
const red = "https://red.rettheory.top/";
const api = "/api/account/coursebook";
const courses = {xi:"习概", mao:"毛概", history:"近代史"};
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
};
function link(text, path) {
  const a = node("a", text);
  a.href = red + path;
  a.referrerPolicy = "no-referrer";
  return a;
}
let target, panel, version = 0, loaded = false;
function clear() {
  version++;
  loaded = false;
  panel?.replaceChildren();
}
function heading() {
  const header = node("header");
  const title = node("h2", "红课题本");
  title.id = "my-coursebook-title";
  header.append(title, node("span", "仅自己可见"));
  return header;
}
function render(counts) {
  const header = heading();
  if (!counts) {
    const bind = link("去题本绑定", "?account");
    header.append(bind);
    panel.replaceChildren(header);
    return;
  }
  const rows = node("div", "", "reader-course-rows");
  for (const [id, name] of Object.entries(courses)) {
    const data = counts[id];
    const row = node("div", "", "reader-course");
    const progress = node("progress");
    progress.max = data.total; progress.value = data.graded;
    progress.setAttribute("aria-label",name+"练习进度");
    const cta = link(data.graded ? "继续练习" : "开始练习", "?practice=" + id);
    cta.setAttribute("aria-label", name+"，"+cta.textContent);
    row.append(node("strong",name),progress,node("span",data.graded+" / "+data.total),
      node("span","错题 "+data.wrong), node("span","星标 "+data.stars), cta);
    rows.append(row);
  }
  const remove = node("button","解除绑定");
  remove.type = "button";
  remove.onclick = async () => {
    if (!window.confirm("解除绑定后，主站会删除学习统计。题本记录会保留。")) return;
    remove.disabled = true;
    await refresh("DELETE");
  };
  header.append(remove);
  panel.replaceChildren(header,rows);
}
async function refresh(method = "GET") {
  if (!panel?.isConnected || document.hidden || location.pathname !== "/account") return;
  const current = ++version;
  try {
    const response = await fetch(api,{method,cache:"no-store",credentials:"same-origin",
      headers:{"X-Coursebook":"1"},signal:AbortSignal.timeout(10000)});
    if (current !== version) return;
    if ([401,403].includes(response.status)) { clear(); return; }
    if (!response.ok) throw Error("unavailable");
    const {counts} = await response.json();
    if (current !== version || !panel.isConnected) return;
    const serialized = JSON.stringify(counts);
    if (loaded !== serialized || method === "DELETE") render(counts);
    loaded = serialized;
  } catch {
    if (current !== version) return;
    loaded = false;
    const retry = node("button",method === "DELETE" ? "解绑失败，重新查看" : "重新加载");
    retry.type = "button"; retry.onclick = () => refresh();
    const header = heading(); header.append(retry); panel.replaceChildren(header);
  }
}
let homeReady = false;
function mount() {
  const home = document.querySelector(".hero-copy");
  if (homeReady && home && !home.querySelector(".open-redbook")) {
    const a = link("红课题本", "");
    a.className = "open-redbook";
    home.querySelector(".primary")?.after(a);
  }
  const next = location.pathname === "/account" && document.querySelector(".account-shell .reader-profile-head");
  if (next === target && (!next || panel?.isConnected)) return;
  clear(); panel?.remove(); panel = null; target = next;
  if (!target) return;
  panel = node("section", "", "reader-coursebook");
  panel.setAttribute("aria-labelledby","my-coursebook-title");
  const wrapper = target.closest(".site-module-frame") || target;
  wrapper.after(panel);
  refresh();
}
function returning() { if (document.hidden) clear(); else if (panel) refresh(); }
if (location.hostname === "rettheory.top") {
  // Leave the server-rendered tree intact while the router hydrates the page.
  const ready = () => setTimeout(() => { homeReady = true; mount(); }, 450);
  if (document.readyState === "complete") ready();
  else window.addEventListener("load", ready, {once:true});
  mount();
  new MutationObserver(mount).observe(document.body,{childList:true,subtree:true});
  document.addEventListener("visibilitychange",returning);
  window.addEventListener("pagehide",clear);
  window.addEventListener("pageshow",returning);
  setInterval(()=>{if (panel && !document.hidden) refresh();},30000);
}
