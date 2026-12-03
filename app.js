(() => {
'use strict';
const ALL = window.SONGS;
const POOL = ALL.filter(s => s.genres.length > 0);          // ジャンル情報のある曲のみ対象
const FEATS = ['happiness','danceability','energy','acousticness','instrumentalness','liveness','speechiness','bpm'];
const FEAT_LABEL = {happiness:'幸福度',danceability:'踊りやすさ',energy:'エネルギー',acousticness:'アコースティック感'};
const RARE_MAX = 3;                                          // この曲数以下のジャンルを「珍しい」とする

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
  }
  for (const c of kids) if (c != null) n.append(c);
  return n;
};

// ---- ジャンル集計 ----
const genreCount = new Map();
for (const s of ALL) for (const g of s.genres) genreCount.set(g, (genreCount.get(g) || 0) + 1);
const genresByCount = [...genreCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

// ---- 状態 ----
const state = { picked: [], manual: new Set(), seed: 0 };

// ---- ユーティリティ ----
const norm = s => s.toLowerCase().normalize('NFKC');
const fv = (s, k) => s[k] == null ? null : (k === 'bpm' ? Math.min(s[k] / 200, 1) : s[k] / 100);
function vec(s) { return FEATS.map(k => fv(s, k)); }
function dist(a, b) {
  let d = 0, n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] != null && b[i] != null) { d += (a[i] - b[i]) ** 2; n++; }
  return n ? Math.sqrt(d / n) : null;
}
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function minmax(arr) {
  const v = arr.filter(x => x != null); const lo = Math.min(...v), hi = Math.max(...v);
  return arr.map(x => x == null ? 0.5 : (hi === lo ? 0.5 : (x - lo) / (hi - lo)));
}

// ---- 避けるジャンル ----
function avoidSets() {
  const mode = document.querySelector('input[name=mode]:checked').value;
  const fromSongs = new Set(), manual = new Set(state.manual);
  for (const id of state.picked) {
    const s = ALL[id];
    if (mode === 'strict') s.genres.forEach(g => fromSongs.add(g)); else fromSongs.add(s.genres[0]);
  }
  return { mode, fromSongs, all: new Set([...fromSongs, ...manual]) };
}

// ---- レコメンド ----
function recommend() {
  const { mode, all } = avoidSets();
  const wRare = +$('rarity').value / 100;
  const topN = +$('topN').value;
  const pickedSongs = state.picked.map(i => ALL[i]);
  const pickedIds = new Set(state.picked);
  const pickedArtists = new Set(pickedSongs.map(s => s.artist));
  const skipArtist = $('skipArtist').checked;

  const cands = POOL.filter(s => {
    if (pickedIds.has(s.id)) return false;
    if (skipArtist && pickedArtists.has(s.artist)) return false;
    return mode === 'strict' ? !s.genres.some(g => all.has(g)) : !all.has(s.genres[0]);
  });
  if (!cands.length) return { items: [], total: 0 };

  // 珍しさ：そのジャンルが付いた曲数が少ないほど高い
  const rawRare = cands.map(s => s.genres.reduce((a, g) => a + 1 / Math.log(1 + genreCount.get(g)), 0) / s.genres.length);
  const rare = minmax(rawRare);

  // 雰囲気の近さ：選んだ曲との音響特徴の距離（最も近い選曲を採用）
  const pv = pickedSongs.map(vec);
  let sim = cands.map(() => 0), near = cands.map(() => null), useSim = pv.length > 0;
  if (useSim) {
    const d = cands.map((s, i) => {
      let best = null, bj = -1; const v = vec(s);
      pv.forEach((p, j) => { const x = dist(v, p); if (x != null && (best == null || x < best)) { best = x; bj = j; } });
      near[i] = bj >= 0 ? pickedSongs[bj] : null; return best;
    });
    sim = minmax(d).map(x => 1 - x);
  }
  const w = useSim ? wRare : 1;
  const rnd = mulberry(state.seed * 9973 + 7);
  const scored = cands.map((s, i) => ({
    s, rare: rare[i], sim: sim[i], near: near[i],
    score: w * rare[i] + (1 - w) * sim[i] + (state.seed ? rnd() * 0.12 : 0)
  })).sort((a, b) => b.score - a.score);

  // 貪欲選択：同じ主ジャンルが続かないようペナルティ
  const diversify = $('diversify').checked, chosen = [], used = new Map(), pool = [...scored];
  while (chosen.length < topN && pool.length) {
    let bi = 0, bv = -1;
    pool.forEach((c, i) => {
      const v = c.score * (diversify ? 0.8 ** (used.get(c.s.genres[0]) || 0) : 1);
      if (v > bv) { bv = v; bi = i; }
    });
    const [c] = pool.splice(bi, 1); chosen.push(c);
    used.set(c.s.genres[0], (used.get(c.s.genres[0]) || 0) + 1);
  }
  return { items: chosen, total: cands.length, useSim, avoid: all };
}

// ---- 描画 ----
function renderPicked() {
  const box = $('picked'); box.replaceChildren();
  for (const id of state.picked) {
    const s = ALL[id];
    box.append(el('span', { class: 'chip song' }, `${s.title} / ${s.artist}`,
      el('button', { type: 'button', 'aria-label': `${s.title}を外す`, text: '×', onclick: () => { state.picked = state.picked.filter(x => x !== id); update(); } })));
  }
}
function renderGenrePick() {
  const q = norm($('genreFilter').value.trim());
  const { fromSongs } = avoidSets();
  const box = $('genreList'); box.replaceChildren();
  for (const [g, c] of genresByCount) {
    if (q && !norm(g).includes(q)) continue;
    const auto = fromSongs.has(g), on = auto || state.manual.has(g);
    const b = el('button', { type: 'button', 'aria-pressed': on ? 'true' : 'false', class: auto ? 'auto' : '', title: auto ? '選んだ曲から自動で除外中' : '' }, g, el('small', { text: c }));
    if (!auto) b.addEventListener('click', () => { state.manual.has(g) ? state.manual.delete(g) : state.manual.add(g); update(); });
    box.append(b);
  }
}
function meter(label, v) { return el('div', { class: 'meter' }, label, el('i', {}, el('b', { style: `width:${Math.round(v)}%` }))); }
function renderCards(res) {
  const ol = $('cards'); ol.replaceChildren();
  if (!res.items.length) { ol.append(el('li', { class: 'empty', text: '条件に合う曲がありません。避けるジャンルを減らすか、判定を「ゆるめ」にしてみてください。' })); return; }
  for (const it of res.items) {
    const s = it.s, rareGenres = s.genres.filter(g => genreCount.get(g) <= RARE_MAX);
    const why = el('ul', { class: 'why' });
    why.append(el('li', { text: res.avoid.size ? `避けるジャンル（${[...res.avoid].slice(0, 6).join(', ')}${res.avoid.size > 6 ? ' ほか' : ''}）と重なりません` : 'ジャンルの除外条件はありません' }));
    const mainG = s.genres[0];
    why.append(el('li', { text: `主ジャンル「${mainG}」は調査で${genreCount.get(mainG)}曲のみ${genreCount.get(mainG) <= RARE_MAX ? '（かなり珍しい）' : ''}` }));
    if (res.useSim && it.near) why.append(el('li', { text: `『${it.near.title}』と雰囲気が近い（近さ ${Math.round(it.sim * 100)}%）` }));
    const q = encodeURIComponent(`${s.title} ${s.artist}`);
    ol.append(el('li', { class: 'card' },
      el('h3', { text: s.title }),
      el('p', { class: 'artist', text: s.artist }),
      el('div', { class: 'tags' }, ...s.genres.map((g, i) => el('span', { class: 'tag' + (i === 0 ? ' main' : '') + (genreCount.get(g) <= RARE_MAX ? ' rare' : ''), text: g }))),
      why,
      el('div', { class: 'meters' }, ...Object.entries(FEAT_LABEL).map(([k, l]) => s[k] == null ? null : meter(l, s[k]))),
      el('div', { class: 'foot' },
        el('span', { text: `調査での選曲 ${s.listeners}人` }),
        rareGenres.length ? el('span', { text: `珍しいジャンル: ${rareGenres.join(', ')}` }) : null,
        el('a', { href: `https://www.youtube.com/results?search_query=${q}`, target: '_blank', rel: 'noopener noreferrer', text: 'YouTubeで探す ↗' }))));
  }
}
function renderSummary(res) {
  const box = $('summary'); box.replaceChildren();
  if (!state.picked.length && !state.manual.size) {
    box.append('曲を選ぶと、その曲のジャンルを避けた提案になります。いまは全曲から「珍しいジャンル」順に表示しています。'); return;
  }
  const { all } = avoidSets();
  box.append('避けるジャンル：', el('b', { text: [...all].join(' / ') || 'なし' }), ` ／ 候補 ${res.total}曲の中から ${res.items.length}曲を表示`);
}
function renderBars() {
  const max = genresByCount[0][1], box = $('bars'); box.replaceChildren();
  for (const [g, c] of genresByCount)
    box.append(el('div', { class: 'bar' + (c <= RARE_MAX ? ' rare' : '') }, el('span', { text: g }), el('span', { class: 't' }, el('b', { style: `width:${Math.max(c / max * 100, 2)}%` })), el('span', { class: 'n', text: c })));
}
function renderHint() {
  const v = +$('rarity').value;
  $('rarityHint').textContent = state.picked.length
    ? (v >= 75 ? '好みの近さより、珍しいジャンルを優先します。' : v <= 25 ? '選んだ曲と雰囲気（BPM・エネルギーなど）が近い曲を優先します。' : '珍しさと雰囲気の近さを半々で見ます。')
    : '曲を選ぶと「雰囲気の近さ」も使えます（未選択時は珍しさのみ）。';
}
function update() { renderPicked(); renderGenrePick(); renderHint(); const r = recommend(); renderSummary(r); renderCards(r); }

// ---- 検索 ----
const search = $('songSearch'), results = $('songResults');
function showResults() {
  const q = norm(search.value.trim());
  results.replaceChildren();
  if (!q) { results.hidden = true; return; }
  const hits = POOL.filter(s => !state.picked.includes(s.id) && (norm(s.title).includes(q) || norm(s.artist).includes(q))).slice(0, 30);
  if (!hits.length) results.append(el('li', {}, el('small', { text: '見つかりません' })));
  for (const s of hits) results.append(el('li', {}, el('button', { type: 'button', onclick: () => {
    state.picked.push(s.id); state.seed = 0; search.value = ''; results.hidden = true; update(); } }, s.title, el('small', { text: `${s.artist} ・ ${s.genres.join(', ')}` }))));
  results.hidden = false;
}
search.addEventListener('input', showResults);
search.addEventListener('keydown', e => { if (e.key === 'Escape') results.hidden = true; });
document.addEventListener('click', e => { if (!e.target.closest('.search')) results.hidden = true; });

// ---- イベント ----
$('genreFilter').addEventListener('input', renderGenrePick);
for (const id of ['rarity', 'diversify', 'skipArtist', 'topN']) $(id).addEventListener('input', () => { state.seed = 0; update(); });
document.querySelectorAll('input[name=mode]').forEach(r => r.addEventListener('change', () => { state.seed = 0; update(); }));
$('reroll').addEventListener('click', () => { state.seed++; update(); });
$('sample').addEventListener('click', () => {
  const find = t => POOL.find(s => s.title === t);
  state.picked = ['今夜このまま', 'PLAY BACK'].map(find).filter(Boolean).map(s => s.id);
  state.seed = 0; update();
});

$('nSongs').textContent = POOL.length; $('nGenres').textContent = genreCount.size;
renderBars(); update();
})();
