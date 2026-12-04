// Sync API for the inspection app. All data of one user lives under a prefix derived from
// their sync code, so the code is the only key to the data: there are no accounts.
//   <h>/d/<id>            inspection document (JSON)
//   <h>/i/<id>/<ts>-<0|1> marker: newest version of a document (1 = deleted)
//   <h>/p/<photoId>       photo (JPEG)
//   <h>/profile           engineer profile (JSON), metadata.u = time of last change
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export async function prefix(code) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("fac-insp:" + code));
  return [...new Uint8Array(buf)].slice(0, 20).map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function markers(store, h, id) {
  const { blobs } = await store.list({ prefix: `${h}/i/${id ? id + "/" : ""}` });
  return blobs.map((b) => {
    const [docId, tail] = b.key.slice(h.length + 3).split("/");
    const [ts, del] = tail.split("-");
    return { key: b.key, id: docId, u: +ts, d: del === "1" };
  });
}
async function mark(store, h, id, u, deleted) {
  const old = await markers(store, h, id);
  await store.set(`${h}/i/${id}/${u}-${deleted ? 1 : 0}`, "1");
  await Promise.all(old.filter((m) => m.u !== u || m.d !== !!deleted).map((m) => store.delete(m.key)));
}

export function makeHandler(getStore) {
  return async (req) => {
    try {
      const code = (req.headers.get("x-sync-code") || "").trim();
      if (code.length < 12 || code.length > 80) return json({ error: "code" }, 401);
      const store = getStore();
      const h = await prefix(code);
      const [kind, id] = new URL(req.url).pathname.replace(/^\/api\/sync\/?/, "").split("/");
      const m = req.method;
      if (id !== undefined && !ID.test(id)) return json({ error: "id" }, 400);

      if (kind === "index" && m === "GET") {
        const docs = {};
        for (const k of await markers(store, h)) if (!docs[k.id] || k.u > docs[k.id].u) docs[k.id] = { u: k.u, ...(k.d ? { d: 1 } : {}) };
        const pm = await store.getMetadata(`${h}/profile`);
        return json({ docs, profile: pm?.metadata?.u || 0 });
      }
      if (kind === "doc" && id) {
        if (m === "GET") {
          const doc = await store.get(`${h}/d/${id}`, { type: "json" });
          return doc ? json(doc) : json({ error: "missing" }, 404);
        }
        if (m === "PUT") {
          const doc = await req.json();
          const u = +doc.updated || 0;
          if (doc.id !== id || !u) return json({ error: "doc" }, 400);
          const newest = (await markers(store, h, id)).reduce((a, k) => Math.max(a, k.u), 0);
          if (newest > u) return json({ error: "stale", u: newest }, 409);
          await store.setJSON(`${h}/d/${id}`, doc);
          await mark(store, h, id, u, false);
          return json({ ok: true });
        }
        if (m === "DELETE") {
          const b = await req.json().catch(() => ({}));
          const u = +b.u || Date.now();
          await store.delete(`${h}/d/${id}`);
          await Promise.all((b.ph || []).filter((p) => ID.test(p)).map((p) => store.delete(`${h}/p/${p}`)));
          await mark(store, h, id, u, true);
          return json({ ok: true });
        }
      }
      if (kind === "photo" && id) {
        if (m === "GET") {
          const buf = await store.get(`${h}/p/${id}`, { type: "arrayBuffer" });
          return buf ? new Response(buf, { headers: { "content-type": "image/jpeg", "cache-control": "no-store" } }) : json({ error: "missing" }, 404);
        }
        if (m === "PUT") {
          const buf = await req.arrayBuffer();
          if (!buf.byteLength || buf.byteLength > 4.4e6) return json({ error: "size" }, 413);
          await store.set(`${h}/p/${id}`, buf);
          return json({ ok: true });
        }
      }
      if (kind === "profile") {
        if (m === "GET") return json((await store.get(`${h}/profile`, { type: "json" })) || {});
        if (m === "PUT") {
          const p = await req.json();
          await store.setJSON(`${h}/profile`, p, { metadata: { u: +p._u || Date.now() } });
          return json({ ok: true });
        }
      }
      return json({ error: "not found" }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: "server" }, 500);
    }
  };
}
