/**
 * PAGINA DELLE VISITE (`/visita`) · I CONTENUTI.
 *
 * Solo dati: nessuna logica, nessun HTML. Il rendering è in `pagina.ts`. I testi sono BOZZE che approva il titolare
 * sulla pagina di prova (piano «Pagina delle iscrizioni 2027-28», 09/12/2026): si scrive col voi, mai prezzi, mai la
 * scuola statale o altre scuole, le paure solo con fatti veri.
 *
 * ⚠️ Il repository è pubblico. Le recensioni sono testi pubblicati su Google, copiati parola per parola, ma SENZA il
 * nome di chi le ha scritte e senza i nomi di maestre, direttrici o bambini (tagliati con «[…]»): si firmano con la
 * sede e le stelle. Il numero WhatsApp è quello generale della scuola, stampato sui biglietti da visita.
 */

export const SEDI_SLUG = ['giugliano', 'aversa', 'cesa'] as const
export type SedeSlug = (typeof SEDI_SLUG)[number]

export const ETA = ['nido', 'infanzia', 'primaria'] as const
export type Eta = (typeof ETA)[number]

/** Cambia a ogni versione dei testi: finisce nell'evento `richiesta_sito`, così si sa quale pagina ha convinto. */
export const VERSIONE_PAGINA = '2026-12-10.1'

/** La frase sotto il cellulare. Il server la registra con l'ora nell'evento: è l'adesione ai messaggi WhatsApp. */
export const FRASE_CONSENSO =
  'Inviando il modulo accettate che Kidville vi scriva su WhatsApp, o vi telefoni, per fissare la visita. ' +
  'Usiamo il numero solo per questo.'

export interface Foto {
  /** Nome del file senza larghezza ed estensione: `public/visita/foto/<file>-<480|640|828|1200>.webp`. */
  file: string
  alt: string
  /** Proporzioni dell'originale (le tre larghezze le mantengono). */
  larghezza: number
  altezza: number
  /** Sotto le foto di ambiente si scrive la sede. `null` per le foto con i bambini. */
  didascalia: string | null
}

export interface Momento {
  titolo: string
  testo: string
  foto: Foto
  /**
   * La foto da mostrare quando il link dice la sede (`?sede=`), se fra le ritoccate ce n'è una adatta di quella sede.
   * Scelta a mano perché nello stesso pannello una foto non si ripeta; la didascalia della foto dice già la sede giusta.
   */
  perSede?: Partial<Record<SedeSlug, Foto>>
}

export interface SchedaSede {
  slug: SedeSlug
  nome: string
  indirizzo: string
  servizi: Eta[]
  /** Quello che ha solo lei, o che cambia da sede a sede. */
  soloQui: string[]
  /** `null` se la scheda Google non ha ancora recensioni. */
  google: { voto: string; recensioni: number } | null
  foto: Foto[]
}

export interface Recensione {
  sede: SedeSlug
  stelle: number
  testo: string
}

export interface Dubbio {
  domanda: string
  risposta: string
  /** Il reel che risponde, quando è uscito: parte solo se lo si tocca. */
  reel: { src: string; poster: string } | null
}

export interface ContenutiVisita {
  versione: string
  /** Indirizzo pubblico della pagina, per l'anteprima nei messaggi (`og:image` vuole un indirizzo intero). */
  origine: string
  payoff: string
  titoli: Record<'generale' | Eta, string>
  prove: string[]
  rigaVisite: string
  hero: Foto
  giornate: Record<Eta, Momento[]>
  cosaTrovate: string[]
  recensioni: Recensione[]
  dubbi: Dubbio[]
  numeri: { cifra: string; testo: string }[]
  fotoPersonale: Foto
  sedi: SchedaSede[]
  passi: string[]
  /** Posti liberi per sede ed età: la riga compare solo con i numeri veri del titolare. */
  postiLiberi: Partial<Record<SedeSlug, Partial<Record<Eta, number>>>> | null
  whatsapp: { numero: string; leggibile: string }
  /** Il reel «in trenta secondi» sulla pagina di grazie, quando c'è. */
  reelGrazie: { src: string; poster: string } | null
  piede: { ragioneSociale: string; partitaIva: string }
  pixelId: string
}

const foto = (file: string, alt: string, larghezza: number, altezza: number, didascalia: string | null = null): Foto =>
  ({ file, alt, larghezza, altezza, didascalia })

const G = 'Kidville Giugliano'
const A = 'Kidville Aversa'
const C = 'Kidville Cesa'

const F = {
  festa: foto('kidville-infanzia-festa-del-gelato', 'Bambini di Kidville alla festa del gelato, con la tuta della scuola', 1600, 1000),
  scienziate: foto('kidville-infanzia-laboratorio-scienze', 'Due bambine col camice da scienziate durante un laboratorio', 1600, 1600),
  lente: foto('kidville-infanzia-scienziata-con-lente', 'Una bambina col camice guarda con la lente d’ingrandimento', 1600, 1600),
  biscotti: foto('kidville-infanzia-biscotti-di-natale', 'Bambini che decorano i biscotti di Natale', 1600, 1600),
  merenda: foto('kidville-infanzia-merenda', 'Una bambina col fiocco rosso fa merenda con la frutta', 1200, 1200),
  pittura: foto('kidville-infanzia-pittura-cavalletto', 'Bambini che dipingono al cavalletto', 1200, 1200),
  personale: foto('kidville-personale-foto-di-gruppo', 'Il personale di Kidville nella foto di gruppo', 1600, 800),
  gToyStory: foto('kidville-giugliano-nido-sala-toy-story', 'Sala del nido con i colori di Toy Story', 1600, 1195, `Sala del nido · ${G}`),
  gNanna: foto('kidville-giugliano-nido-stanza-nanna', 'Stanza della nanna con le stelle sul soffitto', 1600, 1195, `La stanza della nanna · ${G}`),
  gPsico: foto('kidville-giugliano-nido-psicomotricita', 'Sala di psicomotricità con il percorso morbido', 1600, 1062, `Psicomotricità · ${G}`),
  gPeterPan: foto('kidville-giugliano-aula-peter-pan', 'Aula con Peter Pan disegnato sul muro', 1600, 1062, `Aula · ${G}`),
  gPrimaria: foto('kidville-giugliano-primaria-aula', 'Aula della primaria con la lavagna digitale', 1600, 1062, `Aula della primaria · ${G}`),
  gGioco: foto('kidville-giugliano-nido-sala-gioco', 'Sala gioco del nido', 1600, 1062, `Sala gioco del nido · ${G}`),
  gDumbo: foto('kidville-giugliano-nido-aula-dumbo', 'Aula del nido con Dumbo sul muro', 1600, 1062, `Aula del nido · ${G}`),
  gGioco2: foto('kidville-giugliano-nido-sala-gioco-2', 'Sala gioco del nido vista dall’ingresso', 1600, 1600, `Sala gioco del nido · ${G}`),
  gPrimaria2: foto('kidville-giugliano-primaria-aula-2', 'Banchi di un’aula della primaria', 1600, 1600, `Aula della primaria · ${G}`),
  cFacciata: foto('kidville-cesa-facciata', 'La scuola di Cesa vista dall’alto', 1600, 1195, `La scuola · ${C}`),
  cGiardino: foto('kidville-cesa-facciata-giardino', 'La scuola di Cesa vista dal giardino', 1600, 1600, `Il giardino · ${C}`),
  cNido: foto('kidville-cesa-nido-sezione', 'Sezione del nido', 1600, 1195, `Sezione del nido · ${C}`),
  cVerde: foto('kidville-cesa-infanzia-aula-verde', 'Aula verde dell’infanzia', 1600, 1195, `Aula dell’infanzia · ${C}`),
  cPianoAlto: foto('kidville-cesa-aula-piano-alto', 'Aula luminosa al piano alto', 1600, 1195, `Aula · ${C}`),
  cVolte: foto('kidville-cesa-nido-sala-volte', 'Sala del nido con il soffitto a volte', 1600, 1195, `Sala del nido · ${C}`),
  cPrimaria: foto('kidville-cesa-primaria-aula', 'Aula della primaria', 1600, 1195, `Aula della primaria · ${C}`),
  cNidoAula: foto('kidville-cesa-nido-aula', 'Aula del nido', 1600, 1600, `Aula del nido · ${C}`),
  cRossa: foto('kidville-cesa-aula-rossa', 'Aula con le pareti rosse', 1600, 1195, `Aula · ${C}`),
  aGiardino: foto('kidville-aversa-giardino-scivolo', 'Giardino con lo scivolo', 1600, 1600, `Il giardino · ${A}`),
  aIngresso: foto('kidville-aversa-ingresso-accoglienza', 'Ingresso e accoglienza', 1600, 1195, `L’ingresso · ${A}`),
  aBancone: foto('kidville-aversa-ingresso-bancone', 'Il bancone all’ingresso', 1600, 1600, `L’ingresso · ${A}`),
} satisfies Record<string, Foto>

/** Tutte le foto che la pagina usa: lo script `scripts/landing-foto.mjs` e la prova delle foto leggono da qui. */
export const FOTO_DELLA_PAGINA: readonly Foto[] = Object.values(F)

export const CONTENUTI: ContenutiVisita = {
  versione: VERSIONE_PAGINA,
  origine: 'https://app.kidville.it',
  payoff: 'La città dove cresce chi gioca',
  titoli: {
    generale: 'Dal nido alla primaria: inglese col madrelingua, laboratori ogni settimana e la giornata raccontata nell’app.',
    nido: 'Al nido dai 3 mesi, con le stesse educatrici ogni giorno. E la giornata ve la raccontano nell’app, mentre succede.',
    infanzia: 'A tre anni l’inglese lo fanno già, con il madrelingua. Poi musica, danza e teatro: tutto compreso.',
    primaria: 'Una primaria paritaria con il madrelingua in classe e la lavagna digitale. E la maestra vi racconta la giornata.',
  },
  prove: ['Più di 700 bambini', '3 sedi', '★ 5,0 a Cesa e 4,7 a Giugliano su Google', 'Infanzia e primaria paritarie'],
  rigaVisite: 'Visite su appuntamento dopo le 16. Vi scriviamo su WhatsApp entro pochi minuti.',
  hero: F.festa,
  giornate: {
    nido: [
      { titolo: 'Accoglienza', testo: 'Ogni mattina le stesse educatrici. Ritrovare le facce del giorno prima rende il distacco più semplice.', foto: F.gGioco,
        perSede: { cesa: F.cNido, aversa: F.aIngresso } },
      { titolo: 'Gioco e musica', testo: 'Musica, psicomotricità e gioco, sempre nello stesso ordine: così sa cosa arriva dopo.', foto: F.gPsico,
        perSede: { cesa: F.cNidoAula } },
      { titolo: 'La pappa', testo: 'La pappa ogni giorno alla stessa ora. Quando vede il bavaglino, sa che arriva.', foto: F.cVolte,
        perSede: { giugliano: F.gToyStory } },
      { titolo: 'La nanna', testo: 'Si dorme in una stanza fatta per il riposo, con la luce bassa e le stelle sul soffitto.', foto: F.gNanna },
      { titolo: 'L’uscita', testo: 'Quando venite a prenderlo sapete già com’è andata: la giornata ve la raccontano nell’app.', foto: F.gDumbo,
        perSede: { cesa: F.cGiardino, aversa: F.aBancone } },
    ],
    infanzia: [
      { titolo: 'Accoglienza', testo: 'Si entra dalle 7:30, a Cesa dalle 7:00. In sezione ritrova la sua maestra e i compagni di ogni giorno.', foto: F.cVerde,
        perSede: { aversa: F.aIngresso } },
      { titolo: 'Inglese', testo: 'Il madrelingua di British Institutes entra in classe durante l’orario di scuola. Jump, e saltano. Stop, e si fermano.', foto: F.gPeterPan,
        perSede: { cesa: F.cPianoAlto } },
      { titolo: 'Laboratori', testo: 'Scienze, pittura, musica, danza e teatro: imparano con le mani, e le maestre preparano ogni gioco come una lezione.', foto: F.scienziate },
      { titolo: 'A tavola', testo: 'La merenda e il pranzo tutti insieme: anche assaggiare è una cosa che si impara.', foto: F.merenda },
      { titolo: 'L’uscita', testo: 'Si esce entro le 16, o si resta al Long time fino alle 18. E nell’app trovate com’è andata.', foto: F.pittura },
    ],
    primaria: [
      { titolo: 'In classe', testo: 'C’è la LIM, la lavagna digitale: alla lavagna ci vanno loro, uno alla volta.', foto: F.gPrimaria },
      { titolo: 'Inglese', testo: 'Il madrelingua di British Institutes in classe, durante l’orario di scuola. È compreso, non è un corso a parte.', foto: F.cPrimaria },
      { titolo: 'La giornata nell’app', testo: 'Nell’app la maestra vi racconta la giornata di vostro figlio, non quella della classe.', foto: F.gPrimaria2 },
    ],
  },
  cosaTrovate: [
    'Inglese col madrelingua di British Institutes dai 3 anni, compreso.',
    'Musica, danza, teatro, psicomotricità e robotica.',
    'La giornata di vostro figlio raccontata nell’app Kidville.',
    'Si esce entro le 16, e c’è il Long time fino alle 18 per chi lo chiede.',
    'Per il bonus nido dell’INPS vi diamo tutti i documenti che servono.',
  ],
  recensioni: [
    { sede: 'cesa', stelle: 5, testo: 'E pensare che i primi giorni piangeva disperato, ad oggi vederlo felice mi riempie il cuore di gioia […] Grazie per la pazienza, vederlo sereno è la dimostrazione che sta in buone mani' },
    { sede: 'giugliano', stelle: 5, testo: 'Consiglio questa struttura. Ho trovato serietà e professionalità. Esperienza positiva e molto costruttiva. Le insegnanti del nido tutte molto dolci, pazienti e capaci.' },
    { sede: 'giugliano', stelle: 5, testo: '[…] l’attenzione che mettono nel seguire non solo i bambini nei loro percorsi di crescita ma anche le famiglie mettendosi sempre a disposizione per un confronto o un consiglio. Una tranquillità impagabile per una mamma!' },
    { sede: 'cesa', stelle: 5, testo: 'vedere la felicità negli occhi dei miei bambini ogni volta che entrano mi riempie il cuore di gioia. […] Una scuola colorata, inclusiva ,innovativa, e soprattutto una scuola dove non lascia indietro nessuno. La loro priorità è il benessere del bambino.' },
    { sede: 'giugliano', stelle: 5, testo: 'Consiglio vivamente questa scuola ..innanzitutto per la professionalità delle maestre e del direttore , i bambini sono veramente il fulcro :dalla didattica ai giochi per i più piccoli, per la creatività, per la mensa.' },
    { sede: 'giugliano', stelle: 5, testo: 'I miei bimbi di 1 e 2 anni hanno partecipato al campo estivo e non vediamo l’ora di iniziare l anno scolastico a settembre! Tutto perfetto, dalla direzione alle maestre♥️' },
    { sede: 'cesa', stelle: 5, testo: 'Ottimo istituto pieno di amore e gioia la direttrice una persona eccezionale e unica, disponibile in ogni occasione e pronta a risolvere qualsiasi tipo di problema maestre uniche , una scuola eccezionale che non cambierei per niente al mondo.' },
  ],
  dubbi: [
    {
      domanda: 'È troppo piccolo per il nido.',
      risposta: 'A un anno, per stare bene, gli basta sapere cosa succede dopo. Per questo trova ogni giorno le stesse educatrici e la giornata sempre nello stesso ordine: accoglienza, pappa, nanna, gioco.',
      reel: null,
    },
    {
      domanda: 'All’infanzia giocano e basta.',
      risposta: 'Giocano, e tanto. A danza aspettano la musica e partono insieme: è la stessa attenzione che servirà per leggere. A musica battono il ritmo, cioè contano. A teatro parlano davanti a venti persone.',
      reel: null,
    },
    {
      domanda: 'L’inglese lo farà alle elementari.',
      risposta: 'Da noi comincia a tre anni. Il madrelingua di British Institutes entra in classe e insegna giocando, poi le maestre riprendono le stesse parole durante la giornata. Ed è compreso, non è un corso a parte.',
      reel: null,
    },
    {
      domanda: 'In una scuola grande sarà uno dei tanti.',
      risposta: 'Siamo più di settecento bambini, e la paura la capiamo. Nell’app la maestra vi racconta la giornata di vostro figlio, non quella della classe. E se ha avuto una giornata storta, ve lo dice lei.',
      reel: null,
    },
  ],
  numeri: [
    { cifra: '700+', testo: 'bambini nelle tre sedi' },
    { cifra: '3', testo: 'sedi: Giugliano, Aversa e Cesa' },
    { cifra: 'Paritarie', testo: 'l’infanzia e la primaria' },
    { cifra: 'Madrelingua', testo: 'di British Institutes, in classe' },
  ],
  fotoPersonale: F.personale,
  sedi: [
    {
      slug: 'giugliano', nome: G, indirizzo: 'Via Prima Traversa Antica Giardini 5, Giugliano in Campania',
      servizi: ['nido', 'infanzia', 'primaria'],
      soloQui: ['Spagnolo, oltre all’inglese', 'Ingresso dalle 7:30'],
      google: { voto: '4,7', recensioni: 46 },
      foto: [F.gGioco, F.gToyStory, F.gNanna, F.gPsico, F.gPeterPan, F.gPrimaria, F.gDumbo],
    },
    {
      slug: 'aversa', nome: A, indirizzo: 'Via dell’Archeologia 54, Aversa',
      servizi: ['nido', 'infanzia'],
      soloQui: ['Cucina interna', 'Pulmino', 'Ingresso dalle 7:30, aperta anche il sabato mattina'],
      google: null,
      foto: [F.aIngresso, F.aBancone, F.aGiardino],
    },
    {
      slug: 'cesa', nome: C, indirizzo: 'Via Filippo Turati 2, Cesa',
      servizi: ['nido', 'infanzia', 'primaria'],
      soloQui: ['Cucina interna', 'Pulmino', 'Ingresso dalle 7:00, aperta anche il sabato mattina'],
      google: { voto: '5,0', recensioni: 27 },
      foto: [F.cGiardino, F.cFacciata, F.cNido, F.cVerde, F.cPianoAlto, F.cVolte, F.cPrimaria, F.cRossa],
    },
  ],
  passi: [
    'Lasciate il numero qui sotto.',
    'Vi scriviamo su WhatsApp e scegliete giorno e ora, dopo le 16.',
    'Vi accoglie la referente e vi fa vedere la scuola. Se vi piace, il posto lo tenete già da quel giorno.',
  ],
  postiLiberi: null,
  whatsapp: { numero: '393318153108', leggibile: '331 815 3108' },
  reelGrazie: null,
  piede: { ragioneSociale: 'Scuola dell’Infanzia La Favola Società Cooperativa', partitaIva: '03394870616' },
  pixelId: '1652256406137396',
}

/** Il nome dell'età come lo legge un genitore. */
export const NOME_ETA: Record<Eta, string> = { nido: 'Nido', infanzia: 'Infanzia', primaria: 'Primaria' }
/** Sotto il nome dell'età, nei pulsanti del modulo: corto, perché stia su una riga sola in un terzo di telefono. */
export const ANNI_ETA: Record<Eta, string> = { nido: '0-3 anni', infanzia: '3-6 anni', primaria: '6-11 anni' }
export const COMUNE_SEDE: Record<SedeSlug, string> = { giugliano: 'Giugliano', aversa: 'Aversa', cesa: 'Cesa' }
