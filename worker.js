// بوت «علمني» — Cloudflare Worker + Telegram Bot API
import { DATA } from './content.js';

const API = (t, m) => `https://api.telegram.org/bot${t}/${m}`;
const tg = async (env, method, body) => {
  const r = await fetch(API(env.BOT_TOKEN, method), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  try { return await r.json(); } catch (e) { return { ok: false }; }
};

const WELCOME = 'أهلاً 👋 أنا «علمني».\nاختار مجال من تحت، وبعدها مرحلة، وبعدها درس — وكل درس فيه فيديو بيشتغل هنا جوه تليجرام + ملخص قصير.\n\nالمجالات: ';
const PLAY_LABEL = '▶️ شغّل الدرس';
const MENU_LABEL = '☰ القائمة';
const SUMMARY_LABEL = '📄 الملخص';
const PLAY_KEY_LABEL = '▶️ شغل الدرس';

// ---------- state (KV) ----------
const getState = async (env, chat) => {
  if (!env.STATE) return null;
  try { const v = await env.STATE.get('c:' + chat); return v ? JSON.parse(v) : null; } catch (e) { return null; }
};
const setState = async (env, chat, st) => {
  if (!env.STATE) return;
  try { await env.STATE.put('c:' + chat, JSON.stringify(st), { expirationTtl: 60 * 60 * 24 * 30 }); } catch (e) {}
};
const logError = async (env, chat, e) => {
  if (!env.STATE) return;
  try {
    await env.STATE.put('err:' + chat, JSON.stringify({ at: Date.now(), msg: String(e && e.message || e), stack: String(e && e.stack || '').slice(0, 900) }), { expirationTtl: 60 * 60 * 24 * 7 });
  } catch (err) {}
};

// ---------- content helpers ----------
const norm = (s) => (s || '').toString()
  .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/\s+/g, ' ').trim().toLowerCase();

function flatLessons(D) {
  const out = [];
  for (const d of D.domains) for (const s of d.stages) {
    if (s.lessons) for (const L of s.lessons) out.push({ dom: d, stage: s, L });
    for (const g of s.grades || []) for (const sub of g.subjects || []) {
      const stage = { id: sub.id, title: `${g.title} / ${sub.title}`, lessons: sub.lessons || [] };
      for (const L of stage.lessons) out.push({ dom: d, stage, L });
    }
  }
  return out;
}

// exact label we print on a reply-keyboard button -> lesson
const labelOf = (L, base) => `${base + L.n}. ${L.title}`.slice(0, 60);

function buildIndex(D) {
  const byLabel = new Map();
  const byVideo = new Map();
  for (const ctx of flatLessons(D)) {
    byVideo.set(ctx.L.video_id, ctx);
    for (const lab of [labelOf(ctx.L, 0), `${ctx.L.n}. ${ctx.L.title}`]) {
      const arr = byLabel.get(lab) || [];
      arr.push(ctx);
      byLabel.set(lab, arr);
    }
  }
  return { byLabel, byVideo, all: flatLessons(D) };
}
let INDEX = null;
const index = (D) => (INDEX || (INDEX = buildIndex(D)));

function ctxForVideo(D, vid) {
  return index(D).byVideo.get(vid) || null;
}

// Resolve a tapped button to exactly one lesson.
// Primary path: the leading lesson number inside the stage the user is already in.
function resolveLesson(D, text, st) {
  const t = (text || '').trim();
  const m = t.match(/^(\d+)\s*[.·\-]\s*/);
  if (m && st && Array.isArray(st.lessons) && st.lessons.length) {
    const n = Number(m[1]);
    const L = st.lessons.find((x) => x.n === n);
    if (L && L.video_id) {
      const ctx = ctxForVideo(D, L.video_id);
      if (ctx) return ctx;
    }
  }
  const idx = index(D);
  const exact = idx.byLabel.get(t);
  if (exact && exact.length === 1) return exact[0];
  if (exact && exact.length > 1 && st && Array.isArray(st.lessons)) {
    const ids = new Set(st.lessons.map((x) => x.video_id));
    const inStage = exact.filter((c) => ids.has(c.L.video_id));
    if (inStage.length === 1) return inStage[0];
  }
  const n = norm(t);
  const byTitle = idx.all.filter((c) => norm(c.L.title) === n);
  if (byTitle.length === 1) return byTitle[0];
  return null;
}

function findDomain(D, text) {
  const n = norm(text);
  return D.domains.find((d) => norm(d.title) === n || norm(`${d.emoji} ${d.title}`) === n) ||
    D.domains.find((d) => n.includes(norm(d.title)) && norm(d.title).length > 2) || null;
}

function findStage(dom, text) {
  const m = (text || '').match(/مرحلة\s*(\d+)/);
  if (m) return dom.stages[Number(m[1]) - 1] || null;
  const n = norm(text);
  return dom.stages.find((s) => norm(s.title) === n) || null;
}

// ---------- keyboards ----------
const kb = (rows) => ({ keyboard: [...rows, [{ text: MENU_LABEL }]], resize_keyboard: true, is_persistent: true });

function mainKb(D) {
  const items = D.domains.map((d) => ({ text: `${d.emoji} ${d.title}`.trim() }));
  const rows = [];
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
  return kb(rows);
}
const stageKb = (dom) => kb(dom.stages.map((s, i) => [{ text: `مرحلة ${i + 1}: ${s.title}` }]));
const schoolKb = (dom) => {
  const rows = [];
  for (const s of dom.stages) for (const g of s.grades || []) for (const sub of g.subjects || []) rows.push([{ text: `${g.title} · ${sub.title}` }]);
  return kb(rows);
};
const lessonKb = (lessons) => kb(lessons.map((L) => [{ text: labelOf(L, 0) }]));

// ---------- texts ----------
function lessonText(ctx) {
  const { L, stage, dom } = ctx;
  const head = `${dom.emoji} ${dom.title} › ${stage.title}\nالدرس ${L.n}: ${L.title}\nالقناة: ${L.channel}`;
  if (L.summary_status === 'done' && L.summary_points && L.summary_points.length) {
    const pts = L.summary_points.map((x, i) => `${i + 1}. ${x}`).join('\n');
    return `${head}\n\n${pts}${L.applied_step ? `\n\n✅ خطوة تطبيقية: ${L.applied_step}` : ''}`;
  }
  return head;
}
function summaryText(ctx) {
  const { L, stage, dom } = ctx;
  if (L.summary_status === 'done' && L.summary_points && L.summary_points.length) {
    const pts = L.summary_points.map((p, i) => `${i + 1}. ${p}`).join('\n');
    return `📄 ملخص الدرس\n${dom.title} › ${stage.title}\n${L.title}\n\n${pts}${L.applied_step ? `\n\n✅ خطوة تطبيقية: ${L.applied_step}` : ''}`;
  }
  return `📄 ملخص الدرس ده لسه مش جاهز — الفيديو تحت 👇`;
}

const playUrl = (origin, vid) => origin + '/play?l=' + encodeURIComponent(vid);
const playBtn = (origin, vid) => ({ inline_keyboard: [[{ text: PLAY_LABEL, url: playUrl(origin, vid) }]] });

async function sendLesson(env, chat, ctx, origin) {
  await setState(env, chat, {
    domId: ctx.dom.id,
    stageId: ctx.L.video_id,
    lessons: ctx.stage.lessons || [],
    stageTitle: ctx.stage.title,
    domTitle: ctx.dom.title,
  });
  return tg(env, 'sendMessage', {
    chat_id: chat,
    text: lessonText(ctx),
    reply_markup: playBtn(origin, ctx.L.video_id),
  });
}

// ---------- router ----------
async function onText(env, D, chat, text, origin) {
  const t = (text || '').trim();

  if (t === '/start' || t === '/help') {
    return tg(env, 'sendMessage', {
      chat_id: chat,
      text: WELCOME + D.domains.map((d) => `${d.emoji} ${d.title}`).join(' · '),
      reply_markup: mainKb(D),
    });
  }
  if (t === '/menu' || t === MENU_LABEL || t === 'القائمة') {
    return tg(env, 'sendMessage', { chat_id: chat, text: 'اختار مجال 👇', reply_markup: mainKb(D) });
  }

  const st = await getState(env, chat);

  // 1) a lesson tap wins over everything else
  const lesson = resolveLesson(D, t, st);
  if (lesson) return sendLesson(env, chat, lesson, origin);

  if (t === SUMMARY_LABEL) {
    const cur = st && st.stageId ? ctxForVideo(D, st.stageId) : null;
    if (!cur) return tg(env, 'sendMessage', { chat_id: chat, text: 'افتح درس الأول وبعدها اضغط «📄 الملخص».', reply_markup: mainKb(D) });
    return tg(env, 'sendMessage', { chat_id: chat, text: summaryText(cur), reply_markup: playBtn(origin, cur.L.video_id) });
  }
  if (t === PLAY_KEY_LABEL) {
    const cur = st && st.stageId ? ctxForVideo(D, st.stageId) : null;
    if (!cur) return tg(env, 'sendMessage', { chat_id: chat, text: 'افتح درس الأول.', reply_markup: mainKb(D) });
    return tg(env, 'sendMessage', { chat_id: chat, text: cur.L.title, reply_markup: playBtn(origin, cur.L.video_id) });
  }

  // 2) school subject tap
  if (st && st.domId) {
    const d = D.domains.find((x) => x.id === st.domId);
    if (d && d.kind === 'school') {
      for (const s of d.stages) for (const g of s.grades || []) for (const sub of g.subjects || []) {
        if (norm(`${g.title} · ${sub.title}`) === norm(t)) {
          await setState(env, chat, { domId: d.id, stageId: null, lessons: sub.lessons || [], stageTitle: `${g.title} / ${sub.title}`, domTitle: d.title });
          return tg(env, 'sendMessage', {
            chat_id: chat,
            text: `${g.title} · ${sub.title} — ${(sub.lessons || []).length} دروس\nاختار درس 👇`,
            reply_markup: lessonKb(sub.lessons || []),
          });
        }
      }
    }
  }

  // 3) domain tap
  const dom = findDomain(D, t);
  if (dom) {
    await setState(env, chat, { domId: dom.id });
    if (dom.kind === 'school') {
      return tg(env, 'sendMessage', {
        chat_id: chat,
        text: `${dom.emoji} ${dom.title}\nاختار الصف والمادة 👇`,
        reply_markup: schoolKb(dom),
      });
    }
    return tg(env, 'sendMessage', {
      chat_id: chat,
      text: `${dom.emoji} ${dom.title} — ${dom.stages.length} مراحل\nاختار مرحلة 👇`,
      reply_markup: stageKb(dom),
    });
  }

  // 4) stage tap
  if (st && st.domId) {
    const d = D.domains.find((x) => x.id === st.domId);
    const stage = d ? findStage(d, t) : null;
    if (stage) {
      await setState(env, chat, { domId: d.id, stageId: null, lessons: stage.lessons || [], stageTitle: stage.title, domTitle: d.title });
      return tg(env, 'sendMessage', {
        chat_id: chat,
        text: `${d.emoji} ${d.title} › ${stage.title}\n${(stage.lessons || []).length} دروس — اختار درس 👇`,
        reply_markup: lessonKb(stage.lessons || []),
      });
    }
  }

  return tg(env, 'sendMessage', {
    chat_id: chat,
    text: 'مش فاهم الاختيار ده. اختار من الأزرار تحت 👇 أو /menu',
    reply_markup: mainKb(D),
  });
}

// ---------- player page ----------
function playerPage(D, vid) {
  const ctx = ctxForVideo(D, vid);
  const title = ctx ? ctx.L.title : 'الدرس';
  const emb = `https://www.youtube-nocookie.com/embed/${vid}?autoplay=1&playsinline=1&rel=0&modestbranding=1&fs=1`;
  const watch = `https://www.youtube.com/watch?v=${vid}`;
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${title}</title>
<style>html,body{margin:0;height:100%;background:#111;color:#fff;font-family:system-ui}
.wrap{height:100%;display:flex;flex-direction:column}
.bar{padding:10px 14px;font-size:14px;line-height:1.5;border-bottom:1px solid #222}
.frame{flex:1;position:relative;background:#000;min-height:0}
.frame iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
.foot{padding:10px 14px;font-size:13px;background:#181818}
.foot a{color:#7ec8ff}</style></head>
<body><div class="wrap"><div class="bar">${title}</div>
<div class="frame"><iframe src="${emb}" referrerpolicy="origin" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>
<div class="foot">لو المشغل ما اشتغلش: <a href="${watch}" target="_blank" rel="noopener">افتح الدرس على يوتيوب</a></div>
</div></body></html>`;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const D = DATA;
    const origin = url.origin;

    if (url.pathname === '/setup') {
      const r = await tg(env, 'setWebhook', {
        url: origin + '/hook',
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
      return new Response(JSON.stringify({ ok: true, build: 'learnni-v2', domains: D.domains.length, lessons: D.totals.lessons }));
    }
    if (url.pathname === '/selftest') {
      // every lesson must resolve from its own button label, with and without stage state
      const idx = index(D);
      const fails = [];
      let ok = 0;
      for (const ctx of idx.all) {
        const lab = labelOf(ctx.L, 0);
        const st = { domId: ctx.dom.id, stageId: null, lessons: ctx.stage.lessons || [] };
        const a = resolveLesson(D, lab, st);
        const b = resolveLesson(D, lab, null);
        const good = a && a.L.video_id === ctx.L.video_id && (!b || b.L.video_id === ctx.L.video_id);
        if (good) ok++; else fails.push({ video_id: ctx.L.video_id, label: lab, byStage: a ? a.L.video_id : null, global: b ? b.L.video_id : null });
      }
      return new Response(JSON.stringify({ total: idx.all.length, ok, fail: fails.length, failures: fails.slice(0, 20) }), { headers: { 'content-type': 'application/json; charset=utf-8' } });
    }
    if (url.pathname === '/last-error') {
      const chat = url.searchParams.get('chat') || '';
      const v = env.STATE ? await env.STATE.get('err:' + chat) : null;
      return new Response(v || '{"none":true}', { headers: { 'content-type': 'application/json; charset=utf-8' } });
    }

    if (url.pathname !== '/hook' || req.method !== 'POST') return new Response('ok');
    if (req.headers.get('x-telegram-bot-api-secret-token') !== env.WEBHOOK_SECRET) return new Response('no', { status: 403 });

    const u = await req.json();
    const from = u.message && u.message.from;
    const allowed = (env.ALLOWED_USER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (allowed.length && !(from && allowed.includes(String(from.id)))) return new Response('ok');

    if (u.message && u.message.text) {
      const chat = u.message.chat.id;
      try { await onText(env, D, chat, u.message.text, origin); }
      catch (e) {
        await logError(env, chat, e);
        await tg(env, 'sendMessage', { chat_id: chat, text: 'حصلت مشكلة مؤقتة. جرب تاني.' });
      }
    }
    return new Response(JSON.stringify({ ok: true }));
  },
};
