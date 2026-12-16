# Occupancy Sensor for Homey

Occupancy Sensor använder Homeys inbyggda zonaktivitet för att följa närvaro och växla mellan **Home**, **Away**, **Night** och **Vacation**. Appen körs lokalt på Homey Pro, med app-ID **com.bitflipping.occupancy**. Belysning, värme och larm styrs i dina egna Flows.

## Kom igång

1. Installera appen på en Homey Pro med firmware 12.9.0 eller senare.
2. Öppna appens inställningar, välj zoner och spara. Zonlistan visar hela sökvägen, så att rum med samma namn går att skilja åt.
3. Lägg till den virtuella enheten **Occupancy Sensor** under Enheter för att se **Aktuellt husläge** och närvarostatus (Occupied, Unoccupied eller Unknown). Använd **Välj husläge** för ett direkt lägesbyte. Flow-korten fungerar även utan den virtuella enheten.
4. Använd **Home mode changed to a specific mode** i ett Flow för att reagera på exempelvis Away.

Minst en aktiv vald zon ger närvaro. När alla valda zoner blir inaktiva börjar inaktivitetstiden räknas. Som standard kan två timmars inaktivitet växla **Home** till **Away** dagtid eller **Night** under nattperioden. Dag- och nattgränserna kan ställas från 15 minuter till 4 timmar i kvartsteg. Nattperioden är 22.00–06.00 enligt Homeys tidszon.

På enheten och med **Set home mode** i ett Flow kan du byta direkt mellan alla fyra huslägen. Tid och zonaktivitet styr de automatiska byten som kan följa. Om du väljer **Home** kl. 04.00 kan automatiken tidigast växla tillbaka till **Night** vid nästa nattstart kl. 22.00. Om du väljer **Night** kl. 21.00 hålls nattläget trots rörelse fram till morgontiden. Är en vald zon då aktiv växlar appen till **Home**. Annars väntar den på aktivitet under dagtid.

Från **Away** ger ny aktivitet **Home** dagtid eller **Night** under nattperioden. Efter 24 timmar i **Away** går huset över till **Vacation**. Tiden räknas från lägesbytet till **Away** och går att ändra i appinställningarna, med snabbval för 24, 48 och 72 timmar. Äldre minutvärden bevaras tills reglaget eller ett snabbval ändras.

Den virtuella enhetens historik registrerar närvaro och när alla valda zoner blir inaktiva. **Senaste lägesbyte** visar det senaste bytet med lokal tid och orsak. Hela listan med upp till 100 byten finns kvar i appinställningarna. Vid varje huslägesbyte visar Homeys Timeline det nya läget och källan. Källan kan vara zonaktivitet, inaktivitet dagtid eller nattetid, tid i Away, ett läge valt på enheten eller via Flow eller aktivitet registrerad via Flow.

## Flow-kort

| Typ | Kort |
| --- | --- |
| När | Home mode changed |
| När | Home mode changed to a specific mode |
| När | Occupancy changed |
| När | Occupancy detected |
| När | No activity for a specified duration |
| Och | Home mode is |
| Då | Set home mode |
| Då | Register activity |

Korten har också svenska namn i Homey. Globala Flow-taggar och utlösarkortens taggar exponerar aktuellt läge, föregående läge, senaste kända aktivitet i ISO 8601, hela inaktiva minuter, närvaro och om närvarostatusen är känd. Kontrollera taggen för känd närvarostatus när ett Flow ska skilja okänd status från inaktivitet.

**Register activity** registrerar en aktivitet vid körningstillfället och startar om inaktivitetsklockan om zonerna är inaktiva. Kortet kan användas för en signal utanför zonerna, till exempel ett Flow från ett manuellt knapptryck. Den virtuella enhetens närvarostatus följer zonerna.

## Lokal utveckling

Använd Node.js 22 och kör följande från projektroten.

```sh
npm ci
npm run lint
npm test
npm run validate
```

För att installera en utvecklingsversion behöver Homey CLI vara inloggad och ha tillgång till en Homey Pro. Kör `npx homey app install` och välj enheten. `npm run validate` använder Homeys publiceringsvalidering.

Se [krav och övergångar](docs/requirements.md) samt [arkitektur, API-underlag och verifiering](docs/architecture.md).
