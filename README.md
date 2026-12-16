# Oche · Dartscore

Oche is een webapp voor 501 dubbel uit met twee spelers. Alle wedstrijd- en beeldverwerking gebeurt lokaal in je browser.

## Starten

1. Pak de ZIP uit en open de map `darts-oche-checkout` in een terminal.
2. Start de lokale webserver met `py -m http.server 8000` op Windows, of `python3 -m http.server 8000` op macOS en Linux.
3. Open [http://localhost:8000](http://localhost:8000) op die computer. **Demo spelen** werkt zonder camera.
4. Om de camera op je telefoon te testen, serveer je de uitgepakte appmap via een statische HTTPS-host. Open die HTTPS-link rechtstreeks in Safari of Chrome en verleen cameratoegang. Het gewone HTTP-adres van de computer op je wifi werkt voor cameratoegang op een telefoon doorgaans niet. Voor een bestaande installatie serveer je de bestanden op hetzelfde webadres en herlaad je de app, zodat de offlinecache kan worden bijgewerkt.

Controleer na bijwerken onder het tandwiel of **Versie 15 · Pijlherkenning** zichtbaar is.

## Testen met het dartbord

1. Zet je telefoon stevig vast met het hele lege bord in beeld. Begin met gelijkmatig licht en een hoek waarbij de pijlschacht in beeld zichtbaar is.
2. Kies **Nieuwe wedstrijd** en daarna **Spelen met camera**. Leg de groene 20 op de echte 20. Controleer of de bull en de dubbel- en tripleringen samenvallen met de draden. Verplaats zo nodig het raster of kies **Zelf uitlijnen** en tik de vier draadkruisingen en het midden van de bullseye aan.
3. Wacht op **Klaar om te gooien**. Gooi drie pijlen in ongeveer 2 à 3 seconden. Kies voor een eerste test drie herkenbare singles, bijvoorbeeld drie keer enkele 20. Controleer of je **20 + 20 + 20 = 60** ziet en de grote stand nog **501** toont. Als je een ander vak raakt, vergelijk met het geraakte vak op het fysieke bord.
4. Kies zo nodig een vak bij **Controleer pijl**, voeg een gemiste detectie handmatig toe via **Worp toevoegen**, of gebruik **Corrigeer worp** om een geregistreerde pijl te wijzigen, te verplaatsen of te verwijderen. Een echte misser die de camera niet ziet, kun je registreren als **Mis · 0**.
5. Haal de pijlen weg en tik **Bord leeg · beurt verwerken**. Bij 60 punten start de volgende speler met drie lege slots en staat de vorige speler op **441** met een gemiddelde van **60,0** per drie darts. Bij een geldige checkout bevestig je het lege bord op dezelfde manier.
6. Herhaal met je normale afstand en kijkhoek, daarna met je normale avondverlichting. Test ook twee pijlen dicht bij elkaar, een pijl naast een draad, een hand die het zicht kort afdekt en herladen vóór het bevestigen. Controleer of bij het leegmaken geen pijl bijkomt en of na herladen de open beurt bewaard blijft. Verander je de positie of zoom, gebruik dan **Bord controleren**.

Vul een gewone beurt aan tot drie geregistreerde pijlen voordat je bevestigt. Bij een bust of checkout mag de beurt eerder eindigen. Bij een bust blijft de beginstand staan. De beurt draagt nul punten en de geregistreerde gegooide darts bij aan het gemiddelde. De browser kan cameratoegang onderbreken wanneer je van app wisselt. Controleer in dat geval de cijfers op het scherm en hervat vanaf een leeg, stil bord.

De herkenning zoekt langs de schacht naar het dunne uiteinde. Als beide mogelijke uiteinden ruim binnen hetzelfde vak liggen, kan de camera die worp automatisch boeken. Bij een verborgen punt, weinig scherpte of licht, of een terugkaatsende pijl kan een enkele camera het raakpunt missen. Een scan van het raster bevestigt alleen de borduitlijning. Controleer de automatische scores bij je eigen opstelling, vooral vlak bij de draden.

## Als de camera hapert of het bord niet gevonden wordt

- Open je HTTPS-link rechtstreeks in Safari of Chrome. Geef cameratoegang en sluit andere apps die de camera gebruiken.
- **Camera hersteld · controleer je raster** betekent dat de stream opnieuw geopend is. Je opgeslagen worpen blijven staan. Haal de pijlen uit het bord, controleer of het raster precies op de draden ligt en tik **Hervat wedstrijd**.
- Bij **Je camera geeft beeld** werkt de livestream. Kies **Zelf uitlijnen** om de vier draadkruisingen en het midden van de bullseye aan te tikken. Als het vorige raster al zichtbaar is, kun je dat bevestigen wanneer het past, of **Opnieuw zoeken** kiezen wanneer je opstelling veranderd is.
- Vervang op je bestaande hosting alle bestanden door de inhoud van de nieuwe projectmap. Herlaad de HTTPS-pagina na een update opnieuw, zodat de offlineversie kan meekomen. Je wedstrijd blijft beschikbaar als je hetzelfde webadres gebruikt.

## Technische controles

Het project heeft geen buildstap of externe app-afhankelijkheden. Met Node.js 22 of nieuwer kun je de regressietests uitvoeren:

```sh
node --test tests/ochescore.test.mjs
```

De tests gebruiken onder meer een gesimuleerd schuin dartbord, snelle opeenvolgende worpen, minder helder beeld met ruis, een schaduw en een handachtige afdekking. Ze meten geen nauwkeurigheid bij een echte telefoon of een echt dartbord.
