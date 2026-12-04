// Drafts the inspection summary with Claude through Netlify AI Gateway (credentials are injected at runtime).
// The engineer reviews and edits the draft in the app before it is used; nothing is written to a job here.
import Anthropic from "@anthropic-ai/sdk";
import { getStore } from "@netlify/blobs";
import { prefix } from "../lib/sync-core.mjs";

const json = (data, status) => Response.json(data, { status, headers: { "cache-control": "no-store" } });

const SYSTEM = `คุณเป็นวิศวกรไฟฟ้าระดับสามัญที่ช่วยร่างบทสรุปรายงานการตรวจสอบและรับรองความปลอดภัยระบบไฟฟ้าประจำปีของโรงงานในประเทศไทย ผู้อ่านคือเจ้าของโรงงานและเจ้าหน้าที่ของกรมโรงงานอุตสาหกรรมหรือกรมสวัสดิการและคุ้มครองแรงงาน วิศวกรผู้ตรวจสอบจะตรวจทานและแก้ไขร่างนี้เองก่อนลงนาม

ข้อมูลที่ได้รับเป็น JSON ของผลตรวจจริงหน้างาน ให้ร่างจากข้อมูลนี้เท่านั้น
- ห้ามแต่งค่าที่วัดได้ พิกัด ชื่ออุปกรณ์ หรือข้อบกพร่องที่ไม่มีในข้อมูล ถ้าข้อมูลส่วนใดไม่พอให้สรุป ให้เขียนเท่าที่ข้อมูลรองรับ
- ใช้ศัพท์ตามมาตรฐานการติดตั้งทางไฟฟ้าสำหรับประเทศไทย (วสท.) และตามถ้อยคำในแบบฟอร์ม เช่น ตู้เมนสวิตช์ แผงย่อย เครื่องป้องกันกระแสเกิน สายต่อหลักดิน
- ข้อเสนอแนะแต่ละข้อต้องบอกว่าอุปกรณ์ใด พบอะไร เสี่ยงอย่างไร และควรแก้ไขอย่างไร โดยเรียงจากเรื่องที่อันตรายที่สุดก่อน
- ผลส่องร้อน (thermal) ประเมินตาม ANSI/NETA MTS Table 100.18 ซึ่งระดับถูกคำนวณมาให้แล้ว ให้ใช้ระดับตามข้อมูล
- อ้างข้อกำหนดของมาตรฐานได้เมื่อมั่นใจ แต่ไม่ต้องระบุเลขข้อ
- ภาษาไทยทางการแบบรายงานวิศวกรรม กระชับ ไม่ใช้อีโมจิ ไม่ใช้ Markdown

รูปแบบผลลัพธ์
- general: สภาพโดยทั่วไปของการติดตั้งอุปกรณ์ เป็นย่อหน้าเดียว ไม่เกิน 3 บรรทัด (ประมาณ 270 ตัวอักษร)
- comments: ความเห็นและข้อเสนอแนะ เป็นข้อ ๆ ขึ้นบรรทัดใหม่ทีละข้อ ขึ้นต้นด้วย "1. " "2. " ตามลำดับ ถ้า form เป็น dlpw ให้รวมไม่เกิน 8 บรรทัด บรรทัดละไม่เกินประมาณ 95 ตัวอักษร ถ้าไม่พบข้อบกพร่องให้เขียนข้อเสนอแนะด้านการบำรุงรักษาที่สอดคล้องกับข้อมูล 1 ถึง 2 ข้อ
- result: "fix" เมื่อมีรายการ "ต้องแก้ไข" หรือผลส่องร้อนระดับควรแก้ไขขึ้นไป มิฉะนั้น "ok"
- days: จำนวนวันที่เหมาะสมให้แก้ไขแล้วเสร็จเมื่อ result เป็น "fix" (เรื่องอันตรายเร่งด่วนให้สั้น เช่น 7 ถึง 15 วัน เรื่องทั่วไป 30 ถึง 90 วัน) เมื่อ result เป็น "ok" ให้เป็น 0`;

const SCHEMA = {
  type: "object",
  properties: {
    general: { type: "string" },
    comments: { type: "string" },
    result: { type: "string", enum: ["ok", "fix"] },
    days: { type: "integer" },
  },
  required: ["general", "comments", "result", "days"],
  additionalProperties: false,
};

export default async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  // Only devices that hold a sync code with data behind it may spend AI credits.
  const code = (req.headers.get("x-sync-code") || "").trim();
  if (code.length < 12 || code.length > 80) return json({ error: "code" }, 401);
  const store = getStore({ name: "insp-sync", consistency: "strong" });
  const { blobs } = await store.list({ prefix: `${await prefix(code)}/i/` });
  if (!blobs.length) return json({ error: "code" }, 401);
  if (!process.env.ANTHROPIC_BASE_URL && !process.env.ANTHROPIC_API_KEY) return json({ error: "noai" }, 503);

  const body = await req.text();
  if (body.length > 200000) return json({ error: "size" }, 413);

  const client = new Anthropic();
  const enc = new TextEncoder();
  // Structured output is asked for first; if the gateway or model turns the request down, ask again in plain form.
  const run = (model, strict) =>
    client.messages.stream({
      model,
      max_tokens: 16000,
      ...(strict ? { output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } } } : {}),
      system: strict ? SYSTEM : SYSTEM + "\n\nตอบเป็น JSON object เดียวที่มีคีย์ general, comments, result, days เท่านั้น ไม่มีข้อความอื่นนอก JSON",
      messages: [{ role: "user", content: `ผลการตรวจสอบ (JSON):\n${body}` }],
    });
  const first = process.env.AI_MODEL || "claude-opus-5-5";
  const tries = [[first, true], ["claude-sonnet-5-5", true], [first, false], ["claude-sonnet-5-5", false]];

  // Stream the JSON text as it is written so the request never sits silent up to the function time limit.
  const out = new ReadableStream({
    async start(ctrl) {
      ctrl.enqueue(enc.encode(" "));
      const fail = (why) => ctrl.enqueue(enc.encode(`\n__ERROR__ ${why}`));
      for (let i = 0; i < tries.length; i++) {
        try {
          const stream = run(...tries[i]);
          stream.on("text", (t) => ctrl.enqueue(enc.encode(t)));
          const msg = await stream.finalMessage();
          if (msg.stop_reason === "refusal" || msg.stop_reason === "max_tokens") fail(`stop ${msg.stop_reason}`);
          break;
        } catch (e) {
          // a model or option the gateway does not serve: try the next form; anything else ends the draft
          const retry = (e instanceof Anthropic.NotFoundError || e instanceof Anthropic.BadRequestError) && i < tries.length - 1;
          if (!retry) {
            console.error(e);
            fail(`${e instanceof Anthropic.APIError ? e.status : ""} ${String(e?.message || e).slice(0, 300)}`);
            break;
          }
        }
      }
      ctrl.close();
    },
  });
  return new Response(out, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
};

export const config = { path: "/api/ai/summary" };
