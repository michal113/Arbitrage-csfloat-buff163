# CRM arbitraż CSFloat → Buff163

Rozszerzenie Edge. Co 150-210 min szuka płynnych skinów, które da się kupić na CSFloat i sprzedać na Buff163 z zyskiem netto od 5% do 25% (po 2,5% opłaty Buff; powyżej 25% to nierealne, nie pokazuje), tylko przedmioty od $10. Okazje idą na Discorda (#arbitraż) jako link do wyszukiwania na CSFloat posortowanego po najniższej cenie. Lista i statusy są na stronie CRM (klik w ikonę rozszerzenia).

Jak liczy:
1. Buff: lista przedmiotów posortowana po liczbie ofert sprzedaży, aż do 20 ofert (płynność).
2. Cena CSFloat do odsiewu ze zrzutu prices.csgotrader.app, więc ten krok nie wysyła zapytań do CSFloat.
3. Najlepszych 20 kandydatów na skan: wykres Buff z 30 dni (ceny transakcji co 12 h; skok = cena teraz > 120% mediany albo mediana z 3 ostatnich dni różni się od wcześniejszej o ponad 30%; zysk zawsze z niższej z ceny teraz i mediany) i najtańsza oferta CSFloat na żywo, co 15-30 s. Limit CSFloat (200 zapytań na okno) jest wspólny z Twoim przeglądaniem: gdy zostaje mniej niż 50, skan czeka do odnowienia limitu.

Instalacja: `edge://extensions` → Tryb dewelopera → Załaduj rozpakowane → ten folder. Wymaga zalogowania na buff.163.com i csfloat.com w Edge. Webhook wpisz na stronie CRM (Ustawienia i log) albo do `webhook.txt` (poza gitem).

Nie liczy: blokady wymiany po zakupie (7 dni), opłat za wypłatę z Buff, Dopplerów (cena zależy od fazy). Progi są w `CFG` na górze `background.js`.

Test analizy wykresu: `node test.js`.
