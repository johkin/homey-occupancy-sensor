# Krav

## Zonaktivitet och närvaro

- Användaren väljer Homey-zoner med hjälp av deras namn och hierarki. Identiteten lagras med zon-ID, så att namnbyten inte ändrar urvalet.
- Minst en aktiv vald zon ger närvaro. Samtliga valda zoner måste vara kända och inaktiva för att inaktivitet ska räknas. Tomt zonurval, saknade zoner utan en känd aktiv vald zon eller otillgängligt zon-API ger okänd närvaro. Nytt zonurval startar en ny observationsperiod.
- Inaktivitet räknas från när den sista valda zonen blev inaktiv. Homeys zonstatus och dess tidsstämplar försonas med sparat tillstånd vid omstart.
- Virtuell enhet med Occupied, Unoccupied eller Unknown och aktuellt husläge. Närvaron kan ändras även när husläget ligger kvar.
- Appen ska köras lokalt på Homey Pro med SDK v3 och TypeScript. Hemautomationens åtgärder tillhör användarens Flows.

## Automatiska lägesbyten

| Villkor | Resultat |
| --- | --- |
| Ny aktivitet i Away | Home dagtid, Night under nattperioden när nattspärren tillåter det |
| Aktivitet i Night dagtid | Home. Vid morgongränsen räknas en fortfarande aktiv zon |
| Valda zoner inaktiva minst 120 minuter dagtid | Away om föregående läge är Home |
| Valda zoner inaktiva minst 120 minuter under nattperioden | Night om föregående läge är Home och nattspärren har löpt ut |
| Huset har varit i Away i minst 1 440 minuter | Vacation. Ny aktivitet har företräde vid samma utvärdering |
| Night och morgontiden nås utan aktivitet | Night kvarstår tills aktivitet registreras under dagtid |
| Home väljs på enheten eller i Flow | Automatisk övergång till Night kan ske tidigast vid nästa nattstart |
| Night väljs på enheten eller i Flow före nattperioden | Night kvarstår trots aktivitet fram till nästa morgontid |

Borta- och nattgränserna gäller **sammanhängande** inaktivitet. Semestergränsen gäller förfluten tid i **Away**. Samtliga tre gränser går att konfigurera. Nattperioden inkluderar starttiden och slutar precis vid sluttiden. Standard är 22.00–06.00 i tidszonen som Homey är inställd på.

När huset ligger i Away kräver en aktivitetsstyrd övergång en ny zonaktivering eller **Register activity**. Om nästa nattstart ännu inte har passerat efter ett val av Home leder aktiviteten till Home även under nattperioden.

## Flow, historik och återstart

- Den virtuella enheten och **Set home mode** kan byta direkt från vilket husläge som helst till vilket som helst av de fyra huslägena. Tids- och aktivitetsregler gäller för de automatiska byten som kan följa.
- Tillhandahåll alla åtta kort i README, både för lägen och närvaro. En inaktivitetsgräns körs en gång per sammanhängande period och argumentvärde. Flow-kort med samma gräns matchas vid samma händelse. Om en ny gräns läggs till när den redan har passerats, utlöses den vid nästa utvärdering.
- **Occupancy changed** körs när appen observerar en ny känd närvarostatus. Okänd status exponeras i den virtuella enheten och taggarna. **Occupancy detected** körs vid övergång till aktiv närvaro och för **Register activity**. Vid en manuell puls representerar närvarotaggarna fortfarande zonernas status.
- Spara husläge, tid för ett explicit valt Home eller Night, kända närvarotider och nådda inaktivitetsgränser över omstarter.
- Visa senaste faktiska huslägesbytet på den virtuella enheten med Homeys lokala tid, översatta lägen och orsak. Val av samma läge skapar ingen ny historikpost.
- Visa de 100 senaste faktiska lägesbytena med tid, föregående och nytt läge samt orsak. Visa även tillgängliga och saknade zoner, senaste lyckade avläsning, fel och aktuell närvarostatus.
- Skriv en post i Homeys Timeline vid varje faktiskt huslägesbyte med det nya läget och den utlösande källan. Skilj på zonaktivitet, inaktivitetsregler, läge valt på enheten eller via Flow och aktivitet registrerad via Flow.
