// CRM arbitraż: kupno na CSFloat, sprzedaż na Buff163.
// Skan co 150-210 min: lista Buff wg liczby ofert (płynność) + ceny CSFloat ze zrzutu csgotrader (zero zapytań do CSFloat),
// potem dla najlepszych: wykres Buff (skoki ceny) i najtańsza oferta CSFloat na żywo, powoli. Tylko czytanie.

const CFG = {
  minListings: 20,      // płynność: ofert sprzedaży na Buff
  minProfit: 0.05,      // zysk netto po opłacie Buff
  buffFee: 0.025,       // opłata sprzedawcy Buff
  minUsd: 1,            // najtańsza oferta CSFloat od $1
  spike: 1.2,           // Buff teraz > 120% mediany z wykresu = podejrzany skok
  maxBuffPages: 150,    // 80 przedmiotów na stronę
  maxLive: 20,          // ile przedmiotów na skan sprawdzam na żywo (CSFloat + wykres Buff)
  recheckH: 6,          // nie sprawdzaj ponownie tego samego wcześniej niż po 6 h
  resendH: 24,          // ten sam przedmiot na Discorda najwyżej raz na 24 h (chyba że zysk +3 pp)
  everyMin: [150, 210],
  buffGap: [3000, 6000],      // przerwy między zapytaniami do Buff
  csfloatGap: [15000, 30000], // przerwy między zapytaniami do CSFloat (ochrona przed banem)
  csfloatBackoffMin: 180      // po 429 z CSFloat: żadnych zapytań do CSFloat przez 3 h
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

async function buff(path) {
  const r = await fetch('https://buff.163.com' + path, { credentials: 'include' });
  const j = await r.json().catch(() => ({}));
  if (j.code === 'Login Required' || r.status === 401) throw new Error('BUFF_LOGIN');
  if (j.code !== 'OK') throw new Error('Buff: ' + (j.code || r.status) + ' ' + (j.error || j.msg || ''));
  return j.data;
}

async function csfloatNajtanszy(name) {
  const r = await fetch(`https://csfloat.com/api/v1/listings?market_hash_name=${encodeURIComponent(name)}&sort_by=lowest_price&type=buy_now&limit=3`, { credentials: 'include' });
  if (r.status === 429) throw new Error('CSFLOAT_429');
  if (!r.ok) throw new Error('CSFloat HTTP ' + r.status);
  const j = await r.json();
  const arr = Array.isArray(j) ? j : j.data || [];
  return arr.length ? arr[0].price / 100 : null;
}

// Wykres Buff: mediana i skok. ref = ostrożna cena sprzedaży (niższa z teraz i mediany).
function analizaWykresu(hist, teraz) {
  const p = hist.map(x => +x[1]).filter(x => x > 0).sort((a, b) => a - b);
  if (p.length < 5) return { mediana: null, skok: false, ref: teraz };
  const mediana = p[p.length >> 1];
  const skok = teraz > mediana * CFG.spike || p[p.length - 1] > mediana * 1.5;
  return { mediana, skok, ref: Math.min(teraz, mediana) };
}

let trwa = false;
async function skan() {
  if (trwa) return;
  trwa = true;
  const start = Date.now();
  try {
    const [cf, fx] = await Promise.all([
      fetch('https://prices.csgotrader.app/latest/csfloat.json').then(r => r.json()),
      fetch('https://prices.csgotrader.app/latest/exchange_rates.json').then(r => r.json())
    ]);
    const cny = fx.CNY;
    if (!cny) throw new Error('brak kursu CNY');

    // 1. Płynność z Buff: przedmioty od najwięcej ofert, aż do progu.
    const kandydaci = [];
    let strony = 0, plynnych = 0;
    for (let p = 1; p <= CFG.maxBuffPages; p++) {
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
        if (est >= CFG.minProfit) kandydaci.push({ n, id: it.id, listingi: it.sell_num, buffCny: +it.sell_min_price, cfUsd, est });
      }
      if (koniec) break;
      await czekaj(los(CFG.buffGap));
    }
    kandydaci.sort((a, b) => b.est - a.est);
    await log(`Buff: ${strony} stron, ${plynnych} płynnych (≥${CFG.minListings} ofert), ${kandydaci.length} kandydatów ze zrzutu`);

    // 2. Na żywo: wykres Buff + najtańsza oferta CSFloat, tylko kilkanaście sztuk, powoli.
    const crm = (await get('crm')) || {};
    const blokadaCf = (await get('csfloatBlokada')) || 0;
    if (Date.now() < blokadaCf) await log('CSFloat wstrzymany po 429 do ' + new Date(blokadaCf).toLocaleTimeString('pl-PL'));
    let sprawdzone = 0, wyslane = 0;
    for (const k of kandydaci) {
      if (sprawdzone >= CFG.maxLive || Date.now() < blokadaCf) break;
      const stary = crm[k.n];
      if (stary && Date.now() - stary.sprawdzono < CFG.recheckH * 3600e3) continue;
      sprawdzone++;

      await czekaj(los(CFG.buffGap));
      const h = await buff(`/api/market/goods/price_history/buff?game=csgo&goods_id=${k.id}&currency=CNY&days=30`).catch(() => buff(`/api/market/goods/price_history/buff?game=csgo&goods_id=${k.id}&currency=CNY&days=7`));
      const w = analizaWykresu(h.price_history || [], k.buffCny);

      await czekaj(los(CFG.csfloatGap));
      let cfLow;
      try { cfLow = await csfloatNajtanszy(k.n); }
      catch (e) {
        if (e.message === 'CSFLOAT_429') {
          await set({ csfloatBlokada: Date.now() + CFG.csfloatBackoffMin * 60e3 });
          await log('CSFloat 429: przerywam zapytania do CSFloat na 3 h');
          break;
        }
        throw e;
      }
      if (!cfLow) continue;

      const zysk = (w.ref / cny) * (1 - CFG.buffFee) / cfLow - 1;
      const wpis = {
        ...(stary || { status: 'nowy', notatka: '', dodano: Date.now() }),
        n: k.n, id: k.id, listingi: k.listingi, cfUsd: cfLow,
        buffUsd: k.buffCny / cny, medianaUsd: w.mediana ? w.mediana / cny : null,
        skok: w.skok, zysk, sprawdzono: Date.now()
      };
      const wyslac = zysk >= CFG.minProfit && wpis.status !== 'odrzucony' &&
        (!stary?.wyslano || Date.now() - stary.wyslano > CFG.resendH * 3600e3 || zysk - (stary.zyskWyslany || 0) >= 0.03);
      if (wyslac) {
        await discord(`**+${(zysk * 100).toFixed(1)}%** [${k.n}](${linkCsfloat(k.n)}) · CSFloat $${cfLow.toFixed(2)} → Buff $${(k.buffCny / cny).toFixed(2)} · ${k.listingi} ofert na Buff` + (w.skok ? ' · ⚠️ skok ceny na Buff, liczone z mediany' : ''));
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
    planuj();
  }
}

chrome.alarms.onAlarm.addListener(a => { if (a.name === 'skan') skan(); });
chrome.runtime.onInstalled.addListener(() => planuj(los([2, 4])));
chrome.runtime.onStartup.addListener(() => planuj(los([2, 4])));
chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: 'crm.html' }));
chrome.runtime.onMessage.addListener((m, _, odp) => {
  if (m === 'skan') { if (trwa) odp('już trwa'); else { skan(); odp('start'); } }
  if (m === 'trwa') odp(trwa);
});
