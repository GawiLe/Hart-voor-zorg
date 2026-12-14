# Hart voor Zorg · interactief programmaboekje

Een digitale versie van het programmaboekje voor de festivals van Hart voor Zorg
(V&V Festival, GHZ & GGZ Festival en NURSE. Festival). Eén app, met per festival een databestand.

Bezoekers krijgen:

- **Programma** als blokkenschema (zalen × tijd, zoals in het boekje) of als lijst per ronde, met zoeken
  en filteren op doelgroep (bijv. opleiding bij NURSE.).
- **Plattegrond** om in te zoomen en te verslepen, met aanklikbare stands, activiteiten en voorzieningen.
- **Looproutes** van de ingang (of een andere plek/stand) naar een stand, activiteit of zaal.
- **Standhouders**: zoeken, hoofdpartners bovenaan, per standhouder de workshops die ze geven.
- **Mijn dag**: workshops met een ster en stands met een hartje bewaren, afvinken wat je bezocht hebt,
  waarschuwing bij overlappende keuzes en export naar de agenda (.ics).
- **Nu bezig**: op de festivaldag een balk met de lopende of volgende ronde, en een rode lijn in het schema.

Alles werkt zonder installatie of server-side code: het zijn statische bestanden.

## Bestanden

```
index.html               Overzicht van de festivals
event.html?e=<id>        Het programmaboekje van één festival
beheer.html              Invullen en controleren van een festival
data/events/index.json   Welke festivals op de overzichtspagina staan
data/events/<id>.json    Inhoud per festival (programma, standhouders, stands op de kaart)
data/venues/<id>.json    De locatie: zalen, muren, ingangen, toiletten, looppaden
assets/                  Code en opmaak
```

De locatie (`venues/veenendaal.json`) teken je één keer. Per festival verandert alleen wat er in
`events/<id>.json` staat: workshops, standhouders en waar hun stands staan.

## Plattegrondbouwer (2D, isometrisch en 3D)

`bouwer.html` is de bouwer voor de plattegrond. Bezoekers zien het resultaat in de app als kaart in **2D**,
**isometrisch**, **3D** of als **vlucht** (automatische flyover). Op de kaart kun je zoomen (knijpen, scrollen of
+/−), schuiven (één vinger of slepen) en draaien/kantelen (twee vingers, rechtermuisknop of de draaiknoppen).

- **Gebouw** (geldt voor alle festivals op die locatie, `data/venues/<id>.json`): vloeren, muren, zalen, deuren,
  blokken (balie, podium, trap, lift) en voorzieningen (toiletten, garderobe, ingang…). Een trap of lift kan naar
  zalen op een andere verdieping leiden.
- **Inrichting** (per festival, `layout` in `data/events/<id>.json`): stands, horeca, activiteiten, decor en
  AI-elementen.
- Kies een zaal om er een workshopzaal van te maken en direct workshops met begin- en eindtijd toe te voegen.
- Kies een stand om een standhouder te koppelen en de tekst voor de pop-up in te vullen.
- **AI-ontwerp**: beschrijf een element (bijv. ‘fotobooth met groot hart’) en Claude maakt er een 3D-model en een
  icoon voor de 2D-kaart van. Hiervoor vul je je eigen Anthropic API-sleutel in; die blijft in je browser.
- Leg een afbeelding van de bestaande plattegrond als onderlegger neer en teken hem over. Maten zijn in meters,
  met uitlijnen op 25 cm.
- Ongedaan maken/opnieuw, dupliceren (Ctrl+D), draaien (R) en verwijderen (Delete).
- Alles wordt als concept in de browser bewaard. Publiceren: download de locatie en het festival en zet ze in
  `data/venues/` en `data/events/`.

## Een nieuw festival invullen

1. Open `beheer.html` en kies **+ Nieuw festival…** (de standindeling van het gekozen festival wordt als
   startpunt overgenomen), of kies een bestaand festival om het aan te passen.
2. **Algemeen**: naam, datum, welkomsttekst, workshoprondes, zalen, doelgroep-labels en activiteiten.
3. **Standhouders**: plak de genummerde lijst uit InDesign/Excel in één keer (`12  Nedap`), en vul
   eventueel website, omschrijving en logo aan.
4. **Programma**: klik in het raster op een vak en vul de workshop in. Met *Herhaal in volgende ronde*
   kopieer je een workshop die twee keer gegeven wordt.
5. **Plattegrond**: open de plattegrondbouwer om stands, horeca en zalen te plaatsen.
6. **Controle**: lijst met fouten en aandachtspunten (dubbele boekingen, ontbrekende stands, geen datum…).
7. **Bekijk voorbeeld** toont het boekje zoals bezoekers het zien, met jouw concept.
8. **Download JSON** en zet het bestand in `data/events/`. Voor een nieuw festival voeg je het ook toe
   aan `data/events/index.json`.

Concepten worden automatisch in de browser bewaard (localStorage) tot je ze downloadt.

## Lokaal bekijken

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

(Direct dubbelklikken op `index.html` werkt niet, omdat de browser dan geen databestanden mag laden.)

## Publiceren

Elke statische hosting werkt, bijvoorbeeld GitHub Pages (Settings → Pages → branch kiezen), Netlify of
de eigen webserver. Tip: maak per stand een QR-code naar `event.html?e=<id>#partners/partner/<partner-id>`
en op de tafels/schermen een QR-code naar het programma.

## Gegevensmodel (kort)

| Veld | Uitleg |
|---|---|
| `rounds[]` | `name`, `start`, `end` (HH:MM) |
| `rooms[]` | `id`, `name`, `location`; de plek op de kaart staat in de venue onder `rooms` |
| `sessions[]` | `room`, `start`, `end`, `title`, `speaker`, `partner` (id van een standhouder) of `organisation`, `description`, `tags[]` |
| `partners[]` | `id`, `name`, `stand` (nummer of letter), `main` (hoofdpartner), `website`, `description`, `logo` |
| `layout[]` | Inrichting op de kaart, in meters: `type` (`stand`, `horeca`, `activity`, `decor`, `custom`), `x`, `y` (midden), `w`, `d`, `rot`. Stands hebben een `label` (= standnummer); een nummer mag vaker voorkomen. |
| `activities[]` | `name`, `icon`, `text`; de plek op de kaart staat in `layout` (`type: activity`, `ref`) |
| `tags[]` | Doelgroep-labels met kleur, bijv. de opleidingen bij NURSE. |

Kaartcoördinaten zijn in meters. `tools/migrate_v2.py` zette de oude kaart uit het drukwerk om naar dit model.
