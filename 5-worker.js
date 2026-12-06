// بوت «علمني» — Cloudflare Worker + Telegram Bot API (نفس نمط بوت المكتبة)
import { DATA } from './content.js';
let ORIGIN = 'https://learnni-bot.osama1542026.workers.dev';
const API = (t, m) => `https://api.telegram.org/bot${t}/${m}`;
const tg = async (env, method, body) => {
  const r = await fetch(API(env.BOT_TOKEN, method), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  try { return await r.json(); } catch (e) { return { ok: false }; }
};

const WELCOME = 'أهلاً 👋 أنا «علمني».\nاختار مجال من تحت، وبعدها مرحلة، وبعدها درس — وكل درس فيه فيديو يوتيوب بيشتغل هنا على تليجرام + ملخص قصير.\n\nالمجالات: ';

function mainKb(D) {
  const rows = [];
  const items = D.domains.map((d) => ({ text: `${d.emoji} ${d.title}` }));
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
  rows.push([{ text: '☰ القائمة' }]);
  return { keyboard: rows, resize_keyboard: true, is_persistent: true };
}

function stageKb(D, dom) {
  const rows = dom.stages.map((s, i) => [{ text: `مرحلة ${i + 1}: ${s.title}` }]);
  rows.push([{ text: '☰ القائمة' }]);
  return { keyboard: rows, resize_keyboard: true, is_persistent: true };
}

function lessonKb(D, dom, stage, base) {
  const rows = stage.lessons.map((L) => [{ text: `${base + L.n}. ${L.title}`.slice(0, 60) }]);
  rows.push([{ text: '☰ القائمة' }]);
  return { keyboard: rows, resize_keyboard: true, is_persistent: true };
}

// ---------- state (KV) ----------
const getState = async (env, chat) => {
  if (!env.STATE) return null;
  try { const v = await env.STATE.get('c:' + chat); return v ? JSON.parse(v) : null; } catch (e) { return null; }
};
const setState = async (env, chat, st) => {
  if (!env.STATE) return;
  try { await env.STATE.put('c:' + chat, JSON.stringify(st), { expirationTtl: 60 * 60 * 24 * 30 }); } catch (e) {}
};

// ---------- helpers ----------
const norm = (s) => (s || '').replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLowerCase();

function findDomain(D, text) {
  const n = norm(text);
  return D.domains.find((d) => norm(d.title) === n || norm(`${d.emoji} ${d.title}`) === n) ||
    D.domains.find((d) => n.includes(norm(d.title)));
}
function findStage(dom, text) {
  const m = text.match(/مرحلة\s*(\d+)/);
  if (m) return dom.stages[Number(m[1]) - 1] || null;
  const n = norm(text);
  return dom.stages.find((s) => norm(s.title) === n) || null;
}
function flatLessons(D) {
  const out = [];
  for (const d of D.domains) for (const s of d.stages) {
    if (s.lessons) for (const L of s.lessons) out.push({ dom: d, stage: s, L, base: 0 });
    for (const g of s.grades || []) for (const sub of g.subjects || []) for (const L of sub.lessons)
      out.push({ dom: d, stage: { ...s, title: `${g.title} / ${sub.title}`, lessons: sub.lessons }, L, base: 0 });
  }
  return out;
}
function findLesson(D, text, st) {
  const all = flatLessons(D);
  const n = norm(text);
  // 1) exact title match inside current stage
  if (st && st.stageId) {
    const s = all.find((x) => x.L.id === st.stageId && norm(x.L.title).slice(0, 40) === n.slice(0, 40));
    if (s) return s;
  }
  // 2) exact title match anywhere
  const t = all.find((x) => norm(x.L.title) === n);
  if (t) return t;
  // 2.5) truncated button title (reply keyboards cut the title at 60 chars)
  const n2 = n.replace(/^\d+\s*[.\u00b7\-]\s*/, '');
  const t40 = n2.slice(0, 40);
  if (t40.length >= 8) {
    const cand = all.filter((x) => norm(x.L.title).slice(0, 40) === t40);
    if (cand.length === 1) return cand[0];
  }
  // 3) leading number + current stage
  const m = text.match(/^(\d+)\s*[.·\-]/);
  if (m && st && st.lessons) {
    const L = st.lessons.find((x) => x.n === Number(m[1]));
    if (L) return all.find((x) => x.L.video_id === L.video_id);
  }
  return null;
}

function lessonText(ctx) {
  const { L, stage, dom } = ctx;
  const head = `${dom.emoji} ${dom.title} \u203a ${stage.title}\n\u0627\u0644\u062f\u0631\u0633 ${L.n}: ${L.title}\n\u0627\u0644\u0642\u0646\u0627\u0629: ${L.channel}`;
  if (!L.summary_points || !L.summary_points.length) return head + '\n\n\u0627\u0644\u0645\u0644\u062e\u0635 \u0644\u0633\u0647 \u0628\u064a\u062a\u0643\u062a\u0628.';
  const pts = L.summary_points.map((x, i) => `${i + 1}. ${x}`).join('\n');
  return head + '\n\n' + pts + (L.applied_step ? '\n\n\u2705 \u062e\u0637\u0648\u0629 \u062a\u0637\u0628\u064a\u0642\u064a\u0629: ' + L.applied_step : '');
}
function summaryText(ctx) {
  const { L, stage, dom } = ctx;
  if (!L.summary_points || !L.summary_points.length) {
    return `📄 ملخص الدرس لسه بيتكتب.\n${dom.title} › ${stage.title} › ${L.title}`;
  }
  const pts = L.summary_points.map((p, i) => `${i + 1}. ${p}`).join('\n');
  return `📄 ملخص الدرس\n${dom.title} › ${stage.title}\n${L.title}\n\n${pts}\n\n✅ خطوة تطبيقية: ${L.applied_step}`;
}
const lessonKbButtons = (env, ctx) => ({
  keyboard: [
    [{ text: '▶️ شغل الدرس' }],
    [{ text: '📄 الملخص' }],
    [{ text: '☰ القائمة' }],
  ],
  resize_keyboard: true,
  is_persistent: true,
});

async function sendLesson(env, chat, ctx) {
  await setState(env, chat, { stageId: ctx.L.video_id, lessons: ctx.stage.lessons, stageTitle: ctx.stage.title, domTitle: ctx.dom.title });
  await tg(env, 'sendMessage', {
    chat_id: chat,
    text: lessonText(ctx),
    reply_markup: lessonKbButtons(env, ctx),
  });
  const play = ORIGIN + '/play?l=' + encodeURIComponent(ctx.L.video_id);
  return tg(env, 'sendMessage', {
    chat_id: chat,
    text: 'https://www.youtube.com/watch?v=' + ctx.L.video_id,
    link_preview_options: { prefer_large_media: true, show_above_text: false, is_disabled: false },
    reply_markup: { inline_keyboard: [[{ text: '\u25b6\ufe0f \u0634\u063a\u0644 \u0627\u0644\u062f\u0631\u0633 \u0641\u064a \u0627\u0644\u0645\u0634\u063a\u0644', url: play }]] },
  });
}

// ---------- text router ----------
async function onText(env, D, chat, text) {
  const t = (text || '').trim();
  if (t === '/start' || t === '/help') {
    return tg(env, 'sendMessage', {
      chat_id: chat,
      text: WELCOME + D.domains.map((d) => `${d.emoji} ${d.title}`).join(' · '),
      reply_markup: mainKb(D),
    });
  }
  if (t === '/menu' || t === '☰ القائمة' || t === 'القائمة') {
    return tg(env, 'sendMessage', { chat_id: chat, text: 'اختار مجال 👇', reply_markup: mainKb(D) });
  }

  const st = await getState(env, chat);

  if (t === '📄 الملخص') {
    if (!st || !st.stageId) return tg(env, 'sendMessage', { chat_id: chat, text: 'افتح درس الأول وبعدها اضغط «📄 الملخص».', reply_markup: mainKb(D) });
    const ctx = flatLessons(D).find((x) => x.L.video_id === st.stageId);
    if (!ctx) return tg(env, 'sendMessage', { chat_id: chat, text: 'افتح الدرس تاني من القائمة.', reply_markup: mainKb(D) });
    return tg(env, 'sendMessage', { chat_id: chat, text: summaryText(ctx) });
  }
  if (t === '▶️ شغل الدرس') {
    if (!st || !st.stageId) return tg(env, 'sendMessage', { chat_id: chat, text: 'افتح درس الأول.', reply_markup: mainKb(D) });
    const ctx = flatLessons(D).find((x) => x.L.video_id === st.stageId);
    if (!ctx) return tg(env, 'sendMessage', { chat_id: chat, text: 'افتح الدرس تاني من القائمة.', reply_markup: mainKb(D) });
    return tg(env, 'sendMessage', {
      chat_id: chat, text: `${ctx.L.title}\n${ctx.L.url}`,
      link_preview_options: { prefer_large_media: true, is_disabled: false },
    });
  }

  {
    const hit = findLesson(D, t, st);
    if (hit) return sendLesson(env, chat, hit);
  }
  const dom = findDomain(D, t);
  if (dom) {
    await setState(env, chat, { domId: dom.id });
    if (dom.kind === 'school') {
      // مرحلة ← صف ← مادة
      const rows = [];
      for (const s of dom.stages) for (const g of s.grades || []) for (const sub of g.subjects || [])
        rows.push([{ text: `${g.title} · ${sub.title}` }]);
      rows.push([{ text: '☰ القائمة' }]);
      return tg(env, 'sendMessage', {
        chat_id: chat, text: `${dom.emoji} ${dom.title}\nاختار الصف والمادة 👇`,
        reply_markup: { keyboard: rows, resize_keyboard: true, is_persistent: true },
      });
    }
    return tg(env, 'sendMessage', {
      chat_id: chat, text: `${dom.emoji} ${dom.title} — ${dom.stages.length} مراحل\nاختار مرحلة 👇`,
      reply_markup: stageKb(D, dom),
    });
  }

  if (st && st.lessons && /^\d+\s*[.\u00b7\-]/.test(t)) {
    const early = findLesson(D, t, st);
    if (early) return sendLesson(env, chat, early);
  }
  if (st && st.domId) {
    const d = D.domains.find((x) => x.id === st.domId);
    if (d) {
      if (d.kind === 'school') {
        for (const s of d.stages) for (const g of s.grades || []) for (const sub of g.subjects || []) {
          if (norm(`${g.title} · ${sub.title}`) === norm(t)) {
            await setState(env, chat, { domId: d.id, stageId: null, lessons: sub.lessons, stageTitle: `${g.title} / ${sub.title}`, domTitle: d.title });
            return tg(env, 'sendMessage', {
              chat_id: chat, text: `${g.title} · ${sub.title} — ${sub.lessons.length} دروس\nاختار درس 👇`,
              reply_markup: { keyboard: [...sub.lessons.map((L) => [{ text: `${L.n}. ${L.title}`.slice(0, 60) }]), [{ text: '☰ القائمة' }]], resize_keyboard: true, is_persistent: true },
            });
          }
        }
      } else {
        const stage = findStage(d, t);
        if (stage) {
          await setState(env, chat, { domId: d.id, stageId: null, lessons: stage.lessons, stageTitle: stage.title, domTitle: d.title });
          return tg(env, 'sendMessage', {
            chat_id: chat, text: `${d.emoji} ${d.title} › ${stage.title}\n${stage.lessons.length} دروس — اختار درس 👇`,
            reply_markup: lessonKb(D, d, stage, 0),
          });
        }
      }
    }
  }

  // lesson tap
  const ctx = findLesson(D, t, st);
  if (ctx) return sendLesson(env, chat, ctx);

  return tg(env, 'sendMessage', {
    chat_id: chat,
    text: 'مش فاهم الاختيار ده. اختار من الأزرار تحت 👇 أو /menu',
    reply_markup: mainKb(D),
  });
}

// ---------- player page (Web App) ----------
function playerPage(D, vid) {
  const ctx = flatLessons(D).find((x) => x.L.video_id === vid);
  const title = ctx ? ctx.L.title : 'الدرس';
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>html,body{margin:0;height:100%;background:#111;color:#fff;font-family:system-ui}
.wrap{height:100%;display:flex;flex-direction:column}.bar{padding:10px 14px;font-size:15px}
iframe{flex:1;border:0;width:100%}</style></head>
<body><div class="wrap"><div class="bar">${title}</div>
<iframe src="https://www.youtube.com/embed/${vid}?autoplay=1&rel=0" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>
</div></body></html>`;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const D = DATA;
    ORIGIN = url.origin;

    if (url.pathname === '/setup') {
      const r = await tg(env, 'setWebhook', {
        url: url.origin + '/hook',
        secret_token: env.WEBHOOK_SECRET,
        drop_pending_updates: true,
        allowed_updates: ['message'],
      });
      return new Response(JSON.stringify(r));
    }
    if (url.pathname === '/play') {
      const vid = url.searchParams.get('l') || '';
      return new Response(playerPage(D, vid), { headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    if (url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, build: 'learnni-v1', domains: D.domains.length, lessons: D.totals.lessons }));
    }
    if (url.pathname !== '/hook' || req.method !== 'POST') return new Response('ok');
    if (req.headers.get('x-telegram-bot-api-secret-token') !== env.WEBHOOK_SECRET) return new Response('no', { status: 403 });

    const u = await req.json();
    const from = u.message && u.message.from;
    const allowed = (env.ALLOWED_USER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (allowed.length && !(from && allowed.includes(String(from.id)))) return new Response('ok');

    if (u.message && u.message.text) {
      try { await onText(env, D, u.message.chat.id, u.message.text); }
      catch (e) {
        await tg(env, 'sendMessage', { chat_id: u.message.chat.id, text: 'حصلت مشكلة مؤقتة. جرب تاني.' });
      }
    }
    return new Response(JSON.stringify({ ok: true }));
  },
};
