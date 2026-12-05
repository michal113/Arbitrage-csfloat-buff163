// CRM arbitraż: kupno na CSFloat, sprzedaż na Buff163.
// Skan co 150-210 min: lista Buff wg liczby ofert (płynność) + ceny CSFloat ze zrzutu csgotrader (zero zapytań do CSFloat),
// potem dla najlepszych: wykres Buff (skoki ceny) i najtańsza oferta CSFloat na żywo, powoli. Tylko czytanie.

const CFG = {
  minListings: 20,      // płynność: ofert sprzedaży na Buff
  minProfit: 0.05,      // zysk netto po opłacie Buff
  maxProfit: 0.25,      // zasada Michała: powyżej 25% to nierealne, nie pokazuj wcale (ani Discord, ani CRM)
  minPunkty: 10,        // wykres Buff musi mieć min. 10 punktów z 30 dni (realne transakcje), inaczej nie wysyłam
  buffFee: 0.025,       // opłata sprzedawcy Buff
  minUsd: 10,           // zasada Michała: tylko przedmioty od $10
  spike: 1.2,           // Buff teraz > 120% mediany z wykresu = podejrzany skok
  maxBuffPages: 150,    // 80 przedmiotów na stronę
  maxLive: 20,          // ile przedmiotów na skan sprawdzam na CSFloat
  maxWykresow: 80,      // ile wykresów Buff na skan (odrzuty bez transakcji nie zużywają limitu CSFloat)
  recheckH: 6,          // nie sprawdzaj ponownie tego samego wcześniej niż po 6 h
  resendH: 24,          // ten sam przedmiot na Discorda najwyżej raz na 24 h (chyba że zysk +3 pp)
  everyMin: [150, 210],
  buffGap: [8000, 13000],     // przerwy między zapytaniami do Buff (przy 3-6 s Buff blokował po ok. 100 stronach)
  csfloatGap: [15000, 30000], // przerwy między zapytaniami do CSFloat (ochrona przed banem)
  csfloatBackoffMin: 180,     // po 429 bez nagłówka resetu: żadnych zapytań do CSFloat przez 3 h
  csfloatZapas: 50            // gdy limit CSFloat spadnie poniżej 50, czekam do jego odnowienia
};

const sl = ms => new Promise(r => setTimeout(r, ms));
const los = ([a, b]) => a + Math.random() * (b - a);
const get = k => chrome.storage.local.get(k).then(o => o[k]);
const set = o => chrome.storage.local.set(o);
// Service worker MV3 gaśnie po 30 s bezczynności; wywołanie API rozszerzenia co 10 s go podtrzymuje.
async function czekaj(ms) { while (ms > 0) { const d = Math.min(ms, 10000); await sl(d); ms -= d; await chrome.storage.local.get('x'); } }

async function log(s) {
  const logi = (await get('logi')) || [];
  logi.unshift(new Date().toLocaleString('pl-PL') + '  ' + s);
  await set({ logi: logi.slice(0, 80) });
}

function planuj(min = los(CFG.everyMin)) {
  chrome.alarms.create('skan', { delayInMinutes: min });
  set({ nastepny: Date.now() + min * 60e3 });
}

const enc = s => encodeURIComponent(s).replace(/\(/g, '%28').replace(/\)/g, '%29');
const linkCsfloat = n => `https://csfloat.com/search?market_hash_name=${enc(n)}&sort_by=lowest_price`;
const linkBuff = id => `https://buff.163.com/goods/${id}?from=market#tab=selling&sort_by=price.asc`;

async function discord(content) {
  const webhook = (await get('webhook')) || (await fetch(chrome.runtime.getURL('webhook.txt')).then(r => r.ok ? r.text() : '').catch(() => '')).trim();
  if (!webhook) return log('brak webhooka Discorda, nie wysyłam');
  for (let i = 0; i < 3; i++) {
    const r = await fetch(webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: content.slice(0, 1990), flags: 4 }) }).catch(() => null);
    if (r?.ok) return;
    await sl(r?.status === 429 ? 5000 : 2000);
  }
  log('Discord nie przyjął wiadomości');
}

// Po „访问频率过高” (zbyt częste zapytania) czekam 2-3 min i ponawiam, najwyżej 3 razy.
async function buff(path, proba = 0) {
  const r = await fetch('https://buff.163.com' + path, { credentials: 'include' });
  const j = await r.json().catch(() => ({}));
  if (j.code === 'Login Required' || r.status === 401) throw new Error('BUFF_LOGIN');
  if (j.code !== 'OK') {
    const opis = (j.code || r.status) + ' ' + (j.error || j.msg || '');
    if ((/频率|frequen/i.test(opis) || r.status === 429) && proba < 3) {
      await log('Buff: zbyt częste zapytania, czekam 2-3 min');
      await czekaj(los([120000, 180000]));
      return buff(path, proba + 1);
    }
    throw new Error('Buff: ' + opis);
  }
  return j.data;
}

async function csfloatNajtanszy(name) {
  const r = await fetch(`https://csfloat.com/api/v1/listings?market_hash_name=${encodeURIComponent(name)}&sort_by=lowest_price&type=buy_now&limit=3`, { credentials: 'include' });
  // Limit CSFloat (200 na okno) jest wspólny z Twoim przeglądaniem: zostawiam zapas CFG.csfloatZapas.
  const zostalo = +(r.headers.get('x-ratelimit-remaining') ?? 999);
  const reset = +r.headers.get('x-ratelimit-reset') * 1000 || Date.now() + CFG.csfloatBackoffMin * 60e3;
  if (r.status === 429 || zostalo < CFG.csfloatZapas) await set({ csfloatBlokada: reset + 60e3 });
  if (r.status === 429) throw new Error('CSFLOAT_429');
  if (!r.ok) throw new Error('CSFloat HTTP ' + r.status);
  const j = await r.json();
  const arr = Array.isArray(j) ? j : j.data || [];
  return arr.length ? arr[0].price / 100 : null;
}

// Wykres Buff = ceny transakcji co 12 h z 30 dni (pojedyncze drogie sprzedaże z naklejkami to szum, stąd mediany).
// Skok: cena teraz > 120% mediany albo mediana z ostatnich 3 dni różni się od wcześniejszej o ponad 30%.
// ref = ostrożna cena sprzedaży na Buff (niższa z teraz i mediany).
const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };
function analizaWykresu(hist, teraz, now = Date.now()) {
  const pts = hist.filter(x => x[1] > 0);
  if (pts.length < 10) return { mediana: null, ruch: 0, skok: false, ref: teraz };
  const mediana = med(pts.map(x => x[1]));
  const swieze = med(pts.filter(x => now - x[0] < 3 * 86400e3).map(x => x[1]));
  const wczesniej = med(pts.filter(x => now - x[0] >= 3 * 86400e3).map(x => x[1]));
  const ruch = swieze && wczesniej ? swieze / wczesniej - 1 : 0;
  const skok = teraz > mediana * CFG.spike || Math.abs(ruch) > 0.3;
  return { mediana, ruch, skok, ref: Math.min(teraz, mediana) };
}

let trwa = false;
async function skan() {
  if (trwa) return;
  trwa = true;
  const start = Date.now();
  let za; // minuty do następnego skanu (domyślnie losowo 150-210)
  try {
    // Limit CSFloat wyczerpany: bez sensu męczyć Buff, skan zaraz po odnowieniu limitu.
    const blokada = (await get('csfloatBlokada')) || 0;
    if (Date.now() < blokada) {
      za = (blokada - Date.now()) / 60e3 + los([5, 15]);
      return log('CSFloat: limit prawie wyczerpany, skan przełożony na ' + new Date(Date.now() + za * 60e3).toLocaleTimeString('pl-PL'));
    }
    const [cf, fx] = await Promise.all([
      fetch('https://prices.csgotrader.app/latest/csfloat.json').then(r => r.json()),
      fetch('https://prices.csgotrader.app/latest/exchange_rates.json').then(r => r.json())
    ]);
    const cny = fx.CNY;
    if (!cny) throw new Error('brak kursu CNY');

    // 1. Płynność z Buff: przedmioty od najwięcej ofert, aż do progu. Wynik ważny 2 h (restart Edge go nie powtarza).
    const cache = (await get('przeglad')) || {};
    const swiezy = Date.now() - (cache.kiedy || 0) < 2 * 3600e3;
    const kandydaci = swiezy ? cache.kandydaci : [];
    let strony = 0, plynnych = swiezy ? cache.plynnych : 0;
    for (let p = 1; !swiezy && p <= CFG.maxBuffPages; p++) {
      const d = await buff(`/api/market/goods?game=csgo&page_num=${p}&page_size=80&sort_by=sell_num.desc&min_price=${(CFG.minUsd * cny).toFixed(2)}`);
      strony = p;
      let koniec = !d.items?.length || p >= d.total_page;
      for (const it of d.items || []) {
        if (it.sell_num < CFG.minListings) { koniec = true; break; }
        plynnych++;
        const n = it.market_hash_name;
        if (/Doppler/.test(n)) continue; // cena zależy od fazy, porównanie po samej nazwie jest mylące
        const cfUsd = cf[n]?.starting_at?.price ?? cf[n]?.price;
        const buffUsd = +it.sell_min_price / cny;
        if (!cfUsd || cfUsd < CFG.minUsd || !buffUsd) continue;
        const est = buffUsd * (1 - CFG.buffFee) / cfUsd - 1;
        if (est >= CFG.minProfit && est <= CFG.maxProfit) kandydaci.push({ n, id: it.id, listingi: it.sell_num, buffCny: +it.sell_min_price, cfUsd, est });
      }
      if (koniec) break;
      await czekaj(los(CFG.buffGap));
    }
    kandydaci.sort((a, b) => b.est - a.est);
    if (!swiezy) await set({ przeglad: { kiedy: Date.now(), kandydaci, plynnych } });
    else await log('Buff: używam przeglądu sprzed ' + Math.round((Date.now() - cache.kiedy) / 60e3) + ' min');
    await log(`Buff: ${strony} stron, ${plynnych} płynnych (≥${CFG.minListings} ofert), ${kandydaci.length} kandydatów ze zrzutu`);

    // 2. Na żywo: wykres Buff + najtańsza oferta CSFloat, tylko kilkanaście sztuk, powoli.
    const crm = (await get('crm')) || {};
    let sprawdzone = 0, wyslane = 0, wykresy = 0;
    for (const k of kandydaci) {
      if (sprawdzone >= CFG.maxLive || wykresy >= CFG.maxWykresow || Date.now() < ((await get('csfloatBlokada')) || 0)) break;
      const stary = crm[k.n];
      if (stary && Date.now() - stary.sprawdzono < CFG.recheckH * 3600e3) continue;
      wykresy++;

      await czekaj(los(CFG.buffGap));
      const h = await buff(`/api/market/goods/price_history/buff?game=csgo&goods_id=${k.id}&currency=CNY&days=30`);
      const w = analizaWykresu(h.price_history || [], k.buffCny);
      if ((h.price_history || []).filter(x => x[1] > 0).length < CFG.minPunkty) {
        crm[k.n] = { ...(stary || { status: 'odrzucony', notatka: 'mało transakcji na Buff', dodano: Date.now() }), n: k.n, id: k.id, listingi: k.listingi, cfUsd: k.cfUsd, buffUsd: k.buffCny / cny, medianaUsd: null, skok: false, zysk: k.est, sprawdzono: Date.now() };
        await set({ crm });
        continue; // bez zapytania do CSFloat
      }
      sprawdzone++;

      await czekaj(los(CFG.csfloatGap));
      let cfLow;
      try { cfLow = await csfloatNajtanszy(k.n); }
      catch (e) {
        if (e.message === 'CSFLOAT_429') { await log('CSFloat 429: przerywam do odnowienia limitu'); break; }
        throw e;
      }
      if (!cfLow) continue;

      const zysk = (w.ref / cny) * (1 - CFG.buffFee) / cfLow - 1;
      if (zysk > CFG.maxProfit || cfLow < CFG.minUsd) { delete crm[k.n]; await set({ crm }); continue; } // nierealne albo za tanie: nie pokazuj
      const wpis = {
        ...(stary || { status: 'nowy', notatka: '', dodano: Date.now() }),
        n: k.n, id: k.id, listingi: k.listingi, cfUsd: cfLow,
        buffUsd: k.buffCny / cny, medianaUsd: w.mediana ? w.mediana / cny : null,
        skok: w.skok, ruch: w.ruch, zysk, sprawdzono: Date.now()
      };
      const wyslac = zysk >= CFG.minProfit && zysk <= CFG.maxProfit && wpis.status !== 'odrzucony' &&
        (!stary?.wyslano || Date.now() - stary.wyslano > CFG.resendH * 3600e3 || zysk - (stary.zyskWyslany || 0) >= 0.03);
      if (wyslac) {
        await discord(`**+${(zysk * 100).toFixed(1)}%** [${k.n}](${linkCsfloat(k.n)}) · CSFloat $${cfLow.toFixed(2)} → Buff $${(k.buffCny / cny).toFixed(2)} · ${k.listingi} ofert na Buff` + (w.skok ? ` · ⚠️ nienaturalny ruch ceny na Buff (3 dni vs wcześniej ${w.ruch >= 0 ? '+' : ''}${(w.ruch * 100).toFixed(0)}%), zysk liczony ostrożnie` : ''));
        wpis.wyslano = Date.now(); wpis.zyskWyslany = zysk; wyslane++;
      }
      crm[k.n] = wpis;
      await set({ crm });
    }
    await set({ ostatni: { kiedy: Date.now(), plynnych, kandydaci: kandydaci.length, sprawdzone, wyslane, min: Math.round((Date.now() - start) / 60e3) } });
    await log(`koniec skanu: sprawdzone na żywo ${sprawdzone}, na Discorda ${wyslane}`);
  } catch (e) {
    if (e.message === 'BUFF_LOGIN') {
      await log('Buff: wylogowany');
      const alert = (await get('alertLogin')) || 0;
      if (Date.now() - alert > 12 * 3600e3) { await discord('⚠️ CRM arbitraż: zaloguj się na buff.163.com w Edge, bez tego skan nie działa.'); await set({ alertLogin: Date.now() }); }
    } else await log('błąd: ' + e.message);
  } finally {
    trwa = false;
    planuj(za);
  }
}

chrome.alarms.onAlarm.addListener(a => { if (a.name === 'skan') skan(); });
chrome.runtime.onInstalled.addListener(() => planuj(los([2, 4])));
chrome.runtime.onStartup.addListener(() => planuj(los([2, 4])));
chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: 'crm.html' }));
// Podgląd stanu dla Claude ze strony buff.163.com (Edge nie daje otworzyć crm.html z zewnątrz). Bez webhooka.
chrome.runtime.onMessageExternal.addListener((m, _, odp) => {
  if (m === 'przeladuj') return void chrome.runtime.reload(); // wczytuje nowy kod z dysku
  if (m === 'skan') { odp(trwa ? 'już trwa' : 'start'); if (!trwa) skan(); return; }
  if (m !== 'stan') return;
  chrome.storage.local.get(['logi', 'ostatni', 'crm', 'nastepny', 'csfloatBlokada']).then(o => odp({ ...o, trwa }));
  return true;
});
chrome.runtime.onMessage.addListener((m, _, odp) => {
  if (m === 'skan') { if (trwa) odp('już trwa'); else { skan(); odp('start'); } }
  if (m === 'trwa') odp(trwa);
});
