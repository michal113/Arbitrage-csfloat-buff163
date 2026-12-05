const STATUSY = ['nowy', 'obserwuję', 'kupiony', 'na Buff', 'sprzedany', 'odrzucony'];
const $ = id => document.getElementById(id);
const usd = v => v == null ? '-' : '$' + v.toFixed(2);
const czas = t => t ? new Date(t).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-';
const enc = s => encodeURIComponent(s).replace(/\(/g, '%28').replace(/\)/g, '%29');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

async function rysuj() {
  const { crm = {}, logi = [], ostatni, nastepny, webhook = '' } = await chrome.storage.local.get(null);
  const ukryj = $('ukryj').checked;
  const wiersze = Object.values(crm)
    .filter(w => w.zysk <= 0.25 && w.cfUsd >= 10) // zasady Michała: >25% nierealne, tylko od $10
    .filter(w => !ukryj || (w.status !== 'odrzucony' && (w.zysk >= 0.05 || w.status !== 'nowy')))
    .sort((a, b) => b.zysk - a.zysk);
  $('lista').innerHTML = wiersze.map(w => `
    <tr class="${w.status === 'odrzucony' ? 'odrzucony' : ''}">
      <td><a href="https://csfloat.com/search?market_hash_name=${enc(w.n)}&sort_by=lowest_price" target="_blank">${esc(w.n)}</a>
        · <a href="https://buff.163.com/goods/${w.id}?from=market#tab=price-chart" target="_blank">wykres Buff</a></td>
      <td class="num ${w.zysk >= 0.05 ? 'plus' : 'minus'}">${(w.zysk * 100).toFixed(1)}%</td>
      <td class="num">${usd(w.cfUsd)}</td>
      <td class="num">${usd(w.buffUsd)}</td>
      <td class="num">${usd(w.medianaUsd)}</td>
      <td class="num">${w.listingi}</td>
      <td>${w.skok ? '⚠️ tak' : ''}</td>
      <td>${czas(w.sprawdzono)}</td>
      <td><select data-n="${esc(w.n)}" class="status">${STATUSY.map(s => `<option${s === w.status ? ' selected' : ''}>${s}</option>`).join('')}</select></td>
      <td><input class="notatka" data-n="${esc(w.n)}" value="${esc(w.notatka || '')}"></td>
    </tr>`).join('') || '<tr><td colspan="10">Brak pozycji. Pierwszy skan startuje 2-4 min po uruchomieniu Edge.</td></tr>';
  const trwa = await chrome.runtime.sendMessage('trwa').catch(() => false);
  $('stan').textContent = (trwa ? 'Skan trwa. ' : '') +
    (ostatni ? `Ostatni skan ${czas(ostatni.kiedy)}: ${ostatni.plynnych} płynnych przedmiotów, ${ostatni.kandydaci} kandydatów, ${ostatni.sprawdzone} sprawdzonych na żywo, ${ostatni.wyslane} na Discorda (${ostatni.min} min). ` : 'Jeszcze bez skanu. ') +
    (nastepny ? `Następny ok. ${czas(nastepny)}.` : '');
  $('log').textContent = logi.join('\n');
  if (document.activeElement !== $('webhook')) $('webhook').value = webhook;
}

async function zmien(n, pole, wartosc) {
  const { crm = {} } = await chrome.storage.local.get('crm');
  if (crm[n]) { crm[n][pole] = wartosc; await chrome.storage.local.set({ crm }); }
}

document.addEventListener('change', e => {
  if (e.target.matches('.status')) zmien(e.target.dataset.n, 'status', e.target.value);
  if (e.target.matches('.notatka')) zmien(e.target.dataset.n, 'notatka', e.target.value);
  if (e.target.id === 'ukryj') rysuj();
});
$('skanuj').onclick = async () => { $('stan').textContent = await chrome.runtime.sendMessage('skan'); };
$('zapisz').onclick = () => chrome.storage.local.set({ webhook: $('webhook').value.trim() });
chrome.storage.onChanged.addListener(() => { if (!document.activeElement?.matches('.notatka, #webhook')) rysuj(); });
rysuj();
