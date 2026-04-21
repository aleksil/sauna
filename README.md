# Badstuestrøm i Oslo

En enkel statisk app som regner ut hva en badstuøkt med 6 kW ovn koster i Oslo.

## Hva appen gjør

- henter spotpris for NO1 fra `https://www.hvakosterstrommen.no/strompris-api`
- viser dagens og historiske priser
- regner inn Elvia-nettleie i Oslo
- sammenligner kostnad:
  - uten støtte
  - med strømstøtte
  - med Norgespris
- estimerer om badstuøkten kan flytte husholdningen opp ett fastleddstrinn

## Kjøring

Appen er ren HTML/CSS/JS. Åpne `index.html` i nettleser, eller kjør en enkel lokal server:

```bash
python3 -m http.server
```

Åpne deretter [http://localhost:8000](http://localhost:8000).

## Kilder brukt i modellen

- Hva koster strømmen API
- Elvia nettleiepriser for privatkunder 2026
- NVE strømstøtte for husholdninger
- Regjeringen: spørsmål og svar om Norgespris

## Viktige antakelser

- Oppvarming bruker 6 kW kontinuerlig.
- Under bruk antas ovnen å sykle rundt valgt prosent av maks effekt.
- Nettleie er modellert med Elvia sitt energiledd og et anslag for mulig hopp i fastledd.
- Påslag fra strømleverandør er ikke tatt med.
- Effektledd/fastledd vises som et scenario: hvis badstueøkten blir blant månedens tre høyeste døgnmakser.
