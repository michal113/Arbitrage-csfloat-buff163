// node test.js : sprawdza analizę wykresu Buff (skok vs pojedynczy pik)
const fs = require('fs'), assert = require('assert');
const stub = new Proxy(function () {}, { get: () => stub, apply: () => stub });
const { analizaWykresu } = new Function('chrome', fs.readFileSync(__dirname + '/background.js', 'utf8') + ';return { analizaWykresu };')(stub);
const now = 30 * 86400e3, pts = f => Array.from({ length: 60 }, (_, i) => [i * 12 * 3600e3, f(i)]);

// spokojny wykres z jednym drogim pikiem: bez skoku, sprzedaż po cenie teraz
let w = analizaWykresu(pts(i => (i === 30 ? 12 : 9)), 8, now);
assert(!w.skok && w.ref === 8);
// pompa w ostatnich 3 dniach: skok, sprzedaż liczona z mediany
w = analizaWykresu(pts(i => (i >= 54 ? 14 : 9)), 14, now);
assert(w.skok && w.ref === 9 && w.ruch > 0.3);
console.log('OK');
