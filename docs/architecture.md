# Arkitektur

```mermaid
flowchart LR
  Z[Homey ManagerZones] --> A[SDK-app och zonadapter]
  S[Appinställningar och sparat tillstånd] <--> A
  T[Schemaläggare] --> A
  A --> O[Närvaromotor]
  O --> M[Huslägesmotor]
  M --> A
  A --> F[Flow-kort och globala taggar]
  A --> D[Virtuell enhet]
  A --> N[Homey Timeline]
```

## Verifierat API-underlag

- Athoms `homey-api` har `HomeyAPI.createAppAPI({ homey })`, som använder Homeys lokala URL och den inbyggda API-tokenen. `ManagerZones.getZones()` ger zonbilden. Managern kan anslutas till realtid och levererar `zone.create`, `zone.update` och `zone.delete`. Zone-objektet beskriver `active`, `activeLastUpdated` och föräldern genom `parent` och `getParent()`. [HomeyAPI](https://athombv.github.io/node-homey-api/HomeyAPI.html#createAppAPI) · [ManagerZones](https://athombv.github.io/node-homey-api/HomeyAPIV3Local.ManagerZones.html) · [Zone](https://athombv.github.io/node-homey-api/HomeyAPIV3Local.ManagerZones.Zone.html)
- Lokal SDK v3-app använder behörigheten `homey:manager:api`. Homey har en bred API-behörighet för detta. Implementationens Web API-anrop gäller zoner. SDK:ns inställningslager, Flow-manager och enhetskapabiliteter används för appens egna funktioner. De egna enum-kapabiliteterna publicerar status utan att skapa en rörelse- eller närvarosignal till Homeys zonmotor. [Behörigheter](https://apps.developer.homey.app/the-basics/app/permissions) · [Kapabiliteter och zoneActivity](https://apps.developer.homey.app/the-basics/devices/capabilities#zone-activity) · [Flow-kort](https://apps.developer.homey.app/the-basics/flow) · [Appinställningar](https://apps.developer.homey.app/advanced/custom-views/app-settings)
- Zone Activity, granskad vid commit `f7b1bd5`, bekräftar användningen av `homey-api`, zonprenumerationer, hierarki via `parent` och `activeLastUpdated` för aktivitetslängd. Referensen beskriver också periodisk återanslutning efter uteblivna händelser. Occupancy Sensor har en egen implementation och prenumererar på zonhändelser i normal drift. En HTTP-avläsning ger startvärden och används som reserv en gång per minut när realtiden är otillgänglig. När en återanslutning upptäcks läser appen av zonstatus på nytt. [Zone Activity](https://github.com/Erikvl87/nl.erikvl87.zoneactivity/tree/f7b1bd5)
- Firmwaregolvet 12.9.0 följer Node.js 22-kravet i den valda versionen av `homey-api`. [Homey Node.js 22 Upgrade Guide](https://apps.developer.homey.app/upgrade-guides/node-22)

## Komponenter

- `src/zone-manager.ts` tolkar API-objekten, aggregerar valda zoner och bygger hierarkiska sökvägar. En vald föräldrazon bidrar med den aktivitet som Homey redan rapporterar för den zonen. Appen lägger inte automatiskt till underliggande zoner i urvalet.
- `src/occupancy.ts` reducerar zonbilden till närvarostatus och lagrar start och slut för sammanhängande aktivitet. Senaste aktivitet avser den senaste observerade starten eller slutet för samlad zonaktivitet, eller ett explicit registrerat aktivitetstillfälle.
- `src/mode.ts` utvärderar husläget från närvaro, utvärderingstid, tidsperiod och inställningar. Domänmodulerna importerar varken Homey SDK eller Web API.
- `app.ts` äger adapter och seriell kö för zonhändelser, Flow-åtgärder, konfigurationsbyten och schemalagda omvärderingar. `src/scheduler.ts` väcker appen vid nästa gräns eller minutskifte för att följa Homeys lokala tid, inklusive sommartid.
- `src/settings-store.ts` använder ett versionsmärkt tillståndsdokument i Homeys persistenta applagring. Ett lägesbyte, dess tidsstämpel och historikpost sparas tillsammans. `src/flow-manager.ts` publicerar ögonblicksbilder, matchar Flow-argument och exponerar globala taggar. Enheten speglar appens tillstånd, oberoende av var den placeras.

- Appen använder SDK:ns `ManagerNotifications.createNotification` för att skriva lägesbyten till Homeys Timeline efter att tillståndet sparats. Källan kommer från lägesbytets historikpost. Vid ett leveransfel loggas felet, medan Flow-utlösare och enhetsuppdateringar fortsätter. [ManagerNotifications](https://apps-sdk-v3.developer.homey.app/ManagerNotifications.html#createNotification)

- Skrivskyddade boolean-kapabiliteter loggar inträdet i respektive husläge i Homeys enhetshistorik. Båda värdena har samma titel för respektive läge, så ett lägesbyte skapar en post. Statusvyn visar aktuellt husläge och närvaro. [Kapabiliteter i Homey](https://apps.developer.homey.app/the-basics/devices/capabilities#boolean-capability-options)
- Homey behöver kunna läsa sparade kapabiliteter redan när en befintlig enhet laddas. Appmanifestet behåller därför definitionerna för `occupancy_history`, `last_mode_change` och `mode_control`. De ingår inte i drivrutinens lista för nyparning. Enhetens `onInit` tar bort dem från tidigare parade enheter.

## Begränsningar och publicering

- Homeys aktuella zonstatus är signalkällan. Zoner kan rapportera aktivitet från flera typer av enheter och har Homeys egna regler för när de slutar vara aktiva. Appen bedömer zonaktivitet, inte om en person faktiskt befinner sig i huset.
- Vid omstart kan en nyare tidsstämpel från en vald inaktiv zon flytta fram inaktivitetens början. Där Homey saknar en tidsstämpel återanvänds en sparad inaktivitetstid för samma urval när den finns. I övriga fall börjar inaktivitet räknas från den första användbara observationen. Ett nyare aktivt intervall ersätter en gammal starttid om den nya zonbilden inte ger stöd för överlapp. Om en tidigare aktiv zon blev inaktiv först när en annan vald zon redan var aktiv behålls starttiden. Korta händelser under avbrott kan inte återskapas från senaste zonbilden. Vid fel pausas zonbaserade tidsgränser och saknade zoner kan ge okänd status. Tiden i Away räknas från den sparade övergången till läget, så semestertimern kan löpa ut även när zonstatusen är okänd.
- Tillståndet sparas före Flow-publicering. Ett strömavbrott mellan sparning och leverans kan därför göra att ett enstaka Flow uteblir. Homeys Flow API har ingen transaktion tillsammans med applagringen.
- Inställningsvyn och globala taggarnas namn är på engelska. Kapabiliteter, kort och App Store-text finns även på svenska.
- Homey CLI:s `publish`-validering är en statisk kontroll. Före inskickning behöver paketet provas på den Homey Pro-modell som ska stödjas. Prova parkoppling, Homeys inställningsvy, zonändringar, Flow-matchning och omstart med sparat tillstånd. Den breda API-behörigheten granskas särskilt av Athom. [App Store-riktlinjer](https://apps.developer.homey.app/app-store/guidelines) · [Publicering](https://apps.developer.homey.app/app-store/publishing)

Morgontiden utvärderas av den vanliga minutomvärderingen i Homeys lokala tidszon. En zon som fortfarande är aktiv kan därför lämna Night vid morgontiden utan en ny zonhändelse.
