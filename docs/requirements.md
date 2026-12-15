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
| Valda zoner aktiva | Home, förutom om huset redan är i Night och morgontiden inte har nåtts |
| Valda zoner inaktiva minst 120 minuter dagtid | Away om föregående läge är Home |
| Valda zoner inaktiva minst 120 minuter under nattperioden | Night om föregående läge är Home |
| Valda zoner inaktiva minst 1 440 minuter | Vacation, med prioritet över Away och Night |
| Away och nattperioden börjar | Away kvarstår tills ny aktivitet eller Vacation-gränsen nås |
| Night och morgontiden nås utan aktivitet | Night kvarstår tills aktivitet registreras eller Vacation-gränsen nås |
| Vacation och inaktiviteten fortsätter | Vacation kvarstår |
| Manuell överstyrning | Valt läge kvarstår tills automatiska byten återupptas |

Tidsgränserna gäller **sammanhängande** inaktivitet. Klockslaget när regeln utvärderas avgör om dag- eller nattgränsen gäller. Nattperioden inkluderar starttiden och slutar precis vid sluttiden. Standard är 22.00–06.00 i tidszonen som Homey är inställd på. Båda kortare gränserna och Vacation-gränsen är separata inställningar.

När huset redan är i Night behålls läget fram till morgontiden oavsett zonaktivitet eller aktivitetspuls från Flow. Vid morgontiden räknas en fortfarande aktiv zon direkt. Är alla zoner inaktiva behålls Night tills ny aktivitet registreras, om inte Vacation-gränsen nås först. Manuell överstyrning ändras inte.

## Flow, historik och återstart

- Den virtuella enhetens lägesväljare gör samma manuella överstyrning som Flow. Lägesstyrning visar Automatik eller Manuellt. Knappen Återgå till automatik omvärderar direkt utan att kringgå morgonspärren. Uppdateringen behåller befintliga enheter och deras kopplingar till Flow.
- Tillhandahåll alla nio kort i README, både för lägen och närvaro. En inaktivitetsgräns körs en gång per sammanhängande period och argumentvärde. Flow-kort med samma gräns matchas vid samma händelse. Om en ny gräns läggs till när den redan har passerats, utlöses den vid nästa utvärdering.
- **Occupancy changed** körs när appen observerar en ny känd närvarostatus. Okänd status exponeras i den virtuella enheten och taggarna. **Occupancy detected** körs vid övergång till aktiv närvaro och för **Register activity**. Vid en manuell puls representerar närvarotaggarna fortfarande zonernas status.
- Spara husläge, överstyrning, kända närvarotider och nådda inaktivitetsgränser. Vid återupptagen automatik bedöms aktuella zoner, klockslag och tidsgränser omedelbart.
- Visa senaste faktiska huslägesbytet på den virtuella enheten med Homeys lokala tid, översatta lägen och orsak. En ändring mellan manuell och automatisk styrning utan lägesbyte ändrar inte historiken.
- Visa de 100 senaste faktiska lägesbytena med tid, föregående och nytt läge samt orsak. Visa även tillgängliga och saknade zoner, senaste lyckade avläsning, fel och aktuell närvarostatus.
- Skriv en post i Homeys Timeline vid varje faktiskt huslägesbyte med det nya läget och den utlösande källan. Skilj på zonaktivitet, inaktivitetsregler, manuellt läge satt via Flow och aktivitet registrerad via Flow.
