import { createHash, createHmac, timingSafeEqual } from "node:crypto";

type StudyEnv = { DB: D1Database; COURSEBOOK_MAIL_TOKEN?: string };
type Counts = Record<string, { total: number; graded: number; wrong: number; stars: number }>;
type Reader = { id: string; email: string; uid: string };
export type StudyMessage = {
  token: string; action: "bind" | "publish" | "status" | "unlink";
  bookId: string; generation: string; nonce?: string; proof?: string; revision?: number; counts?: Counts;
};
const mainOrigin = "https://rettheory.top";
const bookOrigin = "https://red.rettheory.top";
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
const sign = (token: string, value: string) => createHmac("sha256", token).update("main-link-v1\n" + value).digest("hex");
function equal(a: string, b: string) {
  return /^[a-f0-9]{64}$/.test(a) && /^[a-f0-9]{64}$/.test(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

// Separate from public profiles, admin lists and the reader's login credentials.
const ready = new WeakSet<D1Database>();
async function bootstrap(db: D1Database) {
  if (ready.has(db)) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS coursebook_private (reader_id TEXT PRIMARY KEY, book_id TEXT NOT NULL UNIQUE, generation TEXT NOT NULL, revision INTEGER NOT NULL, counts TEXT NOT NULL)").run();
  ready.add(db);
}

function counters(input?: Counts) {
  if (!input) return null;
  const clean: Counts = {};
  for (const course of ["xi", "mao", "history"]) {
    const item = input[course];
    if (!item) return null;
    const {total, graded, stars, wrong} = item;
    if (!Number.isSafeInteger(total) || total < 1 || total > 10000 ||
      ![graded, stars, wrong].every(n => Number.isSafeInteger(n) && n >= 0 && n <= total)) return null;
    clean[course] = {total, graded, wrong, stars};
  }
  return clean;
}

function decodeProof(key: string, msg: StudyMessage) {
  const [payload, mac, extra] = (msg.proof || "").split(".");
  if (!payload || extra !== undefined || !mac || !equal(mac, sign(key, payload))) return null;
  try {
    const grant = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (grant.exp > Date.now() && grant.nonce === msg.nonce && grant.bookId === msg.bookId) return grant;
  } catch { /* Invalid grant */ }
  return null;
}

// Named Worker RPC. The browser cannot call this entrypoint.
export async function updateStudy(env: StudyEnv, msg: StudyMessage) {
  const key = env.COURSEBOOK_MAIL_TOKEN, db = env.DB;
  const denied = {ok:false, error:"invalid"};
  if (!key || !equal(key, msg?.token) || !uuid.test(msg.bookId) || !uuid.test(msg.generation)) return denied;
  await bootstrap(db);
  if (msg.action === "unlink" || msg.action === "status") {
    const sql = msg.action === "unlink" ?
      "DELETE FROM coursebook_private WHERE book_id=? AND generation=? RETURNING 1" :
      "SELECT 1 FROM coursebook_private WHERE book_id=? AND generation=?";
    return await db.prepare(sql).bind(msg.bookId, msg.generation).first() ? {ok:true} : {ok:false,error:"missing"};
  }
  const counts = counters(msg.counts);
  if (!counts || !Number.isSafeInteger(msg.revision) || (msg.revision ?? -1) < 0) return denied;
  if (msg.action === "bind") {
    const grant = decodeProof(key, msg);
    if (!grant) return denied;
    const row = await db.prepare("INSERT INTO coursebook_private (reader_id,book_id,generation,revision,counts) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING 1")
      .bind(grant.readerId, msg.bookId, msg.generation, msg.revision, JSON.stringify(counts)).first();
    return row ? {ok:true, uid:grant.uid} : {ok:false, error:"taken"};
  }
  if (msg.action !== "publish") return denied;
  // Neither delayed updates nor retries after an unlink can recreate a binding.
  const updated = await db.prepare("UPDATE coursebook_private SET counts=?,revision=? WHERE book_id=? AND generation=? AND revision<? RETURNING 1")
    .bind(JSON.stringify(counts), msg.revision, msg.bookId, msg.generation, msg.revision).first();
  const exists = updated || await db.prepare("SELECT 1 FROM coursebook_private WHERE book_id=? AND generation=?")
    .bind(msg.bookId, msg.generation).first();
  return exists ? {ok:true} : {ok:false,error:"missing"};
}

export async function coursebookApi(request: Request, env: StudyEnv, lookup: (req:Request) => Promise<Response>) {
  const url = new URL(request.url);
  const authorize = url.pathname === "/api/account/coursebook/authorize";
  const headers = new Headers({"Cache-Control":"private, no-store", "Vary":"Cookie, Origin", "X-Content-Type-Options":"nosniff"});
  const send = (obj:object, status = 200) => Response.json(obj, {status, headers});
  if (url.origin !== mainOrigin || url.search || (!authorize && url.pathname !== "/api/account/coursebook"))
    return send({error:"not_found"},404);
  if (authorize) {
    if (request.headers.get("Origin") !== bookOrigin) return send({error:"origin"},403);
    headers.set("Access-Control-Allow-Origin", bookOrigin);
    headers.set("Access-Control-Allow-Credentials","true");
    if (request.method === "OPTIONS") {
      headers.set("Access-Control-Allow-Methods","POST");
      headers.set("Access-Control-Allow-Headers","Content-Type, X-Coursebook");
      return new Response(null,{status:204,headers});
    }
    if (request.method !== "POST") return send({error:"method"},405);
  } else if ((request.headers.has("Origin") && request.headers.get("Origin") !== mainOrigin) ||
    (request.headers.has("Sec-Fetch-Site") && request.headers.get("Sec-Fetch-Site") !== "same-origin") ||
    !(request.method === "GET" || (request.method === "DELETE" && request.headers.get("Origin") === mainOrigin))) {
    return send({error:"forbidden"},403);
  }
  if (request.headers.get("X-Coursebook") !== "1") return send({error:"forbidden"},403);
  try {
    // Route through the same session lookup as /account, including its Rust proxy if enabled.
    const auth = await lookup(new Request(mainOrigin+"/api/auth/me", {headers:{cookie:request.headers.get("cookie") || ""}}));
    if (!auth.ok) return send({error:"login_required"},auth.status === 401 || auth.status === 403 ? 401 : 503);
    const {user} = await auth.json() as {user:Reader};
    if (!user?.id || !user.uid) return send({error:"login_required"},401);
    if (authorize) {
      const key = env.COURSEBOOK_MAIL_TOKEN;
      if (!key || !request.body || !request.headers.get("Content-Type")?.startsWith("application/json") ||
        Number(request.headers.get("Content-Length")) > 1024) return send({error:"invalid"},400);
      const bytes = new Uint8Array(1024), reader = request.body.getReader();
      let length = 0;
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (length + chunk.value.byteLength > 1024) { await reader.cancel(); return send({error:"invalid"},400); }
        bytes.set(chunk.value,length);
        length += chunk.value.byteLength;
      }
      const {nonce, bookId, emailHash} = JSON.parse(new TextDecoder().decode(bytes.subarray(0,length)));
      if (!uuid.test(nonce) || !uuid.test(bookId)) return send({error:"invalid"},400);
      const payload = Buffer.from(JSON.stringify({nonce,bookId,readerId:user.id,uid:user.uid,exp:Date.now()+120000})).toString("base64url");
      const same = equal(emailHash, createHash("sha256").update(user.email.trim().toLowerCase()).digest("hex"));
      return send({proof:payload+"."+sign(key,payload), uid:user.uid, same});
    }
    const db = env.DB;
    await bootstrap(db);
    if (request.method === "DELETE") {
      await db.prepare("DELETE FROM coursebook_private WHERE reader_id=?").bind(user.id).run();
      return send({counts:null});
    }
    // No query parameters, path IDs, profile IDs, or admin fallback.
    const row = await db.prepare("SELECT counts FROM coursebook_private WHERE reader_id=?").bind(user.id).first<{counts:string}>();
    return send({counts:row ? counters(JSON.parse(row.counts)) : null});
  } catch { return send({error:"unavailable"},503); }
}
