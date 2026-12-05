# CRM arbitraż CSFloat → Buff163

Rozszerzenie Edge. Co 150-210 min szuka płynnych skinów, które da się kupić na CSFloat i sprzedać na Buff163 z zyskiem netto powyżej 5% (po 2,5% opłaty Buff). Okazje idą na Discorda (#arbitraż) jako link do wyszukiwania na CSFloat posortowanego po najniższej cenie. Lista i statusy są na stronie CRM (klik w ikonę rozszerzenia).

Jak liczy:
1. Buff: lista przedmiotów posortowana po liczbie ofert sprzedaży, aż do 20 ofert (płynność).
2. Cena CSFloat do odsiewu ze zrzutu prices.csgotrader.app, więc ten krok nie wysyła zapytań do CSFloat.
3. Najlepszych 20 kandydatów na skan: wykres Buff z 30 dni (mediana; skok ceny > 120% mediany oznaczony, zysk liczony wtedy z mediany) i najtańsza oferta CSFloat na żywo, co 15-30 s. Po 429 z CSFloat przerwa 3 h.

Instalacja: `edge://extensions` → Tryb dewelopera → Załaduj rozpakowane → ten folder. Wymaga zalogowania na buff.163.com i csfloat.com w Edge. Webhook wpisz na stronie CRM (Ustawienia i log) albo do `webhook.txt` (poza gitem).

Nie liczy: blokady wymiany po zakupie (7 dni), opłat za wypłatę z Buff, Dopplerów (cena zależy od fazy). Progi są w `CFG` na górze `background.js`.
