# Jak używać Design Verifier

[Strona projektu](../../README.md) · [Dokumentacja techniczna](../reference.md) · [Rozwiązywanie problemów](../troubleshooting.md)

Podajesz adres strony. Narzędzie wybiera stronę główną i kilka reprezentatywnych podstron, otwiera je w Chromium przy różnych szerokościach i mierzy spójność układu. Dostajesz raport HTML do oglądania oraz Markdown dla agenta, który wdroży poprawki.

## Instalacja

Potrzebujesz Node.js **20.19 lub nowszego**, npm i przeglądarki instalowanej przez Playwright:

```bash
git clone https://github.com/bartek-filipiuk/design-verifier.git
cd design-verifier
npm ci
npm run browsers
```

Na świeżym Linuksie może być potrzebne `npx playwright install --with-deps chromium`, żeby doinstalować biblioteki systemowe przeglądarki. Narzędzie jest sprawdzone lokalnie na Linuksie. Nie potrzebujesz klucza API ani płatnego modelu AI.

## Pierwszy skan

```bash
npm run scan -- https://twoja-strona.pl
```

Podmień adres na własną stronę. Domyślnie skan obejmuje maksymalnie **6 podstron × 3 szerokości**: desktop 1440px, tablet 768px i mobile 390px. Program wypisze ścieżki do:

- `REPORT.html` — otwierasz w zwykłej przeglądarce; zawiera screeny, nakładki SVG i uwagi.
- `AGENT-REPORT.md` — przekazujesz agentowi razem z HTML-em i dostępem do kodu swojej strony.

Każdy skan zapisuje wyniki w nowym katalogu `reports/`. Możesz wybrać nazwę:

```bash
npm run scan -- https://twoja-strona.pl --output reports/pierwszy-przeglad
```

Na Linuksie otworzysz raport poleceniem:

```bash
xdg-open reports/pierwszy-przeglad/REPORT.html
```

Możesz też przeciągnąć plik do przeglądarki. HTML działa offline i zawiera wszystkie obrazy. Przy kolejnym skanie wybierz nową nazwę katalogu albo pomiń `--output`; istniejący raport nie jest nadpisywany.

## Wypróbuj bez skanowania swojej strony

```bash
npm run demo
```

To uruchamia fikcyjną stronę lokalnie, skanuje ją i zamyka serwer. Celowo ma nierówne szerokości paneli, odstępy i kontrolki. Gotowy przykład znajdziesz też w [docs/demo/REPORT.html](../demo/REPORT.html): po sklonowaniu repo otwórz go lokalnie. GitHub pokazuje kod HTML, więc sam plik trzeba pobrać lub otworzyć z dysku.

![Przykładowy raport z liniami wyrównania i uwagami](../images/report-desktop.png)

## Jak czytać raport

1. Sprawdź liczbę wykonanych widoków oraz **Coverage, warnings & methodology**. Brak pomiaru nie oznacza braku problemu.
2. W **Page** wybierz podstronę, a w **Viewport** szerokość.
3. W **Overlay** przełączaj zwykły screen, zmierzone linie wyrównania i siatkę kolumn.
4. Każda uwaga w **Review notes** ma jasny opis problemu, własny wycinek screena z numerami elementów oraz listę pomiarów. **What to change** mówi, co zmienić, a **Done when** — jak sprawdzić poprawkę. **Screenshot focus** wybiera inne wystąpienie; **Open full screenshot** pokazuje pełny kontekst.
5. **Show this evidence** przechodzi do widoku z danym pomiarem. **Actual pixels** pozwala obejrzeć screen bez pomniejszenia.

Zielone linie oznaczają powtarzające się krawędzie, niebieskie — osie środka, fioletowe — wewnętrzne krawędzie treści. Czerwone ramki wskazują elementy porównywane w uwagach o układzie; mogą obejmować także poprawny punkt odniesienia.

**Siatka 12 kolumn jest pomocnicza.** Narzędzie nie stwierdza, że strona używa Bootstrapa ani że musi pasować do tej siatki. Linie wynikające z pomiarów i nakładka kolumn to dwa różne sposoby oglądania układu.

Poprawny widok w innej szerokości jest opisany jako **Matching reference** i ma zielone ramki. Nie jest kolejnym błędem. Szczegóły techniczne i selektory są dostępne po rozwinięciu **measurements & selectors**.

## Co jest sprawdzane

- Szerokości paneli, wspólne krawędzie, osie centrowania i wewnętrzne wcięcia.
- Równość odstępów, paddingu i stylów powtarzalnych elementów.
- Wysokości kontrolek w jednym rzędzie oraz szerokości pól formularza.
- Położenie etykiet w przyciskach i paskach narzędzi.
- Overflow, w tym treść ucięta za krawędzią ekranu (np. gdy `body` ma `overflow-x: hidden`), kolumny tak wąskie, że słowa układają się w słupek (`squeezed-text`), ucięty lub nakładający się tekst i niedziałające załadowane obrazki.
- Za ciasna interlinia nagłówków łamanych na kilka linii (`heading-line-height`): gdy linie stoją bliżej niż 1,1 wielkości fontu, kreski nad „Ó, Ż, Ś” w drugiej i dalszej linii wchodzą w linię wyżej (P2; bez takich znaków P3). Zalecane 1,14–1,2.
- Spójność wspólnej nawigacji między podstronami.
- Wybrane reguły dostępności axe-core oraz osobna heurystyka wygodnego rozmiaru celów dotykowych.

Uwagi o średniej pewności to kandydaci do sprawdzenia. Różnica może być celowa. Narzędzie nie nadaje ogólnej oceny estetyki, nie naprawia kodu i nie zastępuje pełnego audytu dostępności. Obejmuje początkowe publiczne stany stron; nie klika menu, nie loguje się i nie wypełnia formularzy.

## Szybszy lub dokładniej dobrany skan

```bash
# 3 strony × 2 szerokości, bez axe i sitemap
npm run scan -- https://twoja-strona.pl --config examples/quick.json

# Własne ustawienia — najpierw podmień ścieżki w pliku
npm run scan -- https://twoja-strona.pl --config examples/targeted.json

# Lokalna aplikacja, którą masz już uruchomioną
npm run scan -- http://localhost:3000 --pages 3 --no-sitemap
```

`include` przypina podstrony do skanu. `exclude` wyklucza prefiksy ścieżek. `ignoreSelectors` pomija konkretne fragmenty DOM, a `disabledRules` wyłącza wybrane reguły. Pełna lista ustawień jest w [referencji](../reference.md#configuration).

## Co przekazać agentowi

Daj mu `AGENT-REPORT.md`, `REPORT.html` i dostęp do repo strony. Markdown zawiera wszystkie wystąpienia uwag, selektory, pomiary, zalecenia i kryteria odbioru. Gotowy [prompt dla agenta](../../examples/agent-prompt.md) możesz skopiować i dopasować.

Poproś o potwierdzenie problemów przed edycją, poprawki wspólnych komponentów zamiast lokalnych przesunięć oraz ponowny skan po wdrożeniu. Priorytet P1 sprawdza się najpierw, potem P2 i P3. Samo zakończenie programu kodem 0 nie oznacza, że nie znaleziono uwag.

## Osobne pliki SVG

```bash
npm run guides -- reports/pierwszy-przeglad --columns 12 --gutter 24
```

Nakładki powstaną na podstawie zapisanych pomiarów, bez ponownego odwiedzania strony. Nowe skany już mają je w HTML-u. Katalog `guides/` nie może wcześniej istnieć.

Raporty produkcyjne zostają lokalnie i są ignorowane przez Git. Publiczny przykład w repo korzysta wyłącznie z fikcyjnej strony demonstracyjnej.
