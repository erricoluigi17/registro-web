/**
 * L'INFORMATIVA DELLA PAGINA DELLE VISITE (`/visita/privacy`, spec dei tracciamenti del 10/12/2026).
 *
 * L'informativa dell'app (`src/app/privacy/page.tsx`) parla ai genitori iscritti e dice che non ci sono cookie di
 * tracciamento: per la pagina delle visite non è vero. Questa è la sua, leggera come la pagina: stessa testa, stesso
 * piè di pagina, stesso riquadro dei cookie (così il pulsante «Cookie» in fondo funziona anche qui).
 *
 * Titolare, recapito e diritti sono COPIATI dall'informativa dell'app; il resto descrive quello che il codice fa
 * (`script.ts`, `meta.ts`, `google.ts`, `crm/visita-fissata.ts`). Quello che né l'una né la spec dicono (per quanto
 * tempo si tengono i dati, su quale base si comunica la visita fissata di chi non è passato dalla pagina, i
 * trasferimenti fuori dall'Unione) qui non si afferma: è nell'elenco per il responsabile della protezione dei dati.
 * È una bozza: la approvano il titolare e il responsabile prima della pubblicazione. L'11/12/2026 il titolare ha approvato
 * la frase sui cookie nostri e «Come dire di no»; resta bozza per il responsabile della protezione dei dati.
 */
import type { ContenutiVisita } from './contenuti'
import { bannerCookie, escapeHtml as e, logo, piede, testa } from './pagina'
import { scriptConsenso } from './script'
import { CSS_INFORMATIVA } from './stile'

const RECAPITO = 'info@kidville.it'

/** Un capoverso: testo semplice, con il recapito trasformato in link. */
const p = (t: string) => `<p>${e(t).split(RECAPITO).join(`<a href="mailto:${RECAPITO}">${RECAPITO}</a>`)}</p>`
const elenco = (voci: string[]) => `<ul>${voci.map((v) => `<li>${e(v)}</li>`).join('')}</ul>`

type Sezione = { titolo: string; corpo: string }

const SEZIONI: Sezione[] = [
  {
    titolo: 'Chi siamo',
    corpo: p('Questa pagina è di SCUOLA DELL’INFANZIA LA FAVOLA SOCIETA’ COOPERATIVA, la cooperativa delle scuole ' +
      'Kidville, P.IVA e codice fiscale 03394870616, REA CE 240763, con sede legale in Via Silvio Pellico 7, 81030 ' +
      'Cesa (CE). È il titolare del trattamento dei vostri dati. Per qualsiasi domanda scriveteci a info@kidville.it.'),
  },
  {
    titolo: 'I dati del modulo',
    corpo: p('Nel modulo ci lasciate il nome, il numero di telefono, l’email e la sede che vi interessa; se volete, ' +
      'anche il cognome e un messaggio. Insieme salviamo l’età che avete scelto, la vostra risposta sui cookie e da ' +
      'quale campagna arrivate, se il link lo dice. Solo se avete risposto «Accetto», salviamo anche i codici dei ' +
      'cookie di Meta e Google e quelli dell’annuncio su cui avete toccato.') +
      p('Usiamo questi dati per rispondervi e per organizzare la visita. Gli altri usi sono tutti in questa pagina.'),
  },
  {
    titolo: 'Vi ricontattiamo, anche su WhatsApp',
    corpo: p('Con la spunta sulla privacy ci chiedete di ricontattarvi: vi scriviamo su WhatsApp o vi chiamiamo al ' +
      'numero che ci avete lasciato, per scegliere insieme giorno e ora della visita.'),
  },
  {
    titolo: 'I cookie di Meta e Google',
    corpo: p('Nel modulo, e nel riquadro in fondo allo schermo, vi chiediamo se possiamo usare i cookie di Meta e ' +
      'Google. Rispondere serve per inviare il modulo; accettare no: con «No, grazie» il modulo parte lo stesso.') +
      p('Solo dopo «Accetto» la pagina carica il Pixel di Meta e il tag di Google Analytics. Servono a capire se siete ' +
      'arrivati da un nostro annuncio e quante persone guardano la pagina. Scrivono sul vostro telefono dei cookie ' +
      'loro, per esempio:') +
      elenco([
        '_fbp e _fbc, di Meta;',
        '_ga, l’identificativo anonimo di Google Analytics (due anni), e _ga_ seguito da un codice, la sessione.',
      ]) +
      p('Dopo l’invio del modulo, o quando toccate WhatsApp, la pagina dice a Meta e a Google che una richiesta è ' +
      'partita, con la sede e l’età che avete scelto.') +
      // Testo approvato da Luigi l'11/12/2026 («si mettili»): il secondo cookie è quello del «No» dopo l'invio (`script.ts`).
      p('Con «No, grazie» non si carica niente. In tutti e due i casi resta un cookie nostro, kv_consenso, che ricorda ' +
      'la vostra risposta per sei mesi. Se inviate il modulo dopo «Accetto», la pagina ne scrive un secondo, ' +
      'kv_richiesta: un codice a caso della vostra richiesta, senza nome né numero, che serve solo a farci arrivare un ' +
      'vostro «No» dato dopo. Vale solo per le pagine delle visite, dura sei mesi e si cancella quando scegliete «No».'),
  },
  {
    titolo: 'Il contatto comunicato a Meta',
    corpo: p('Se avete risposto «Accetto» e inviate il modulo, il nostro server dice a Meta che è arrivata una ' +
      'richiesta. Le comunica il numero di telefono e l’email in forma cifrata, cioè un’impronta da cui non si possono ' +
      'rileggere, la sede e l’età che avete scelto, i codici dei cookie di Meta e i dati tecnici della connessione ' +
      '(l’indirizzo IP e il tipo di telefono o di browser). Meta li usa per riconoscere se avevate visto un nostro ' +
      'annuncio. Il nome e il messaggio non li comunichiamo.') +
      p('Con «No, grazie» il server non comunica niente.'),
  },
  {
    titolo: 'La visita fissata',
    // Frase scelta da Luigi l'11/12/2026 («Numero ed email»): dice quello che `visita-fissata.ts` manda davvero.
    corpo: p('Per capire se i nostri annunci funzionano, quando una famiglia fissa una visita comunichiamo a Meta i ' +
      'suoi numeri di telefono e, se c’è, la sua email, in forma cifrata. Meta li usa per riconoscere se chi ha ' +
      'fissato la visita aveva visto un nostro annuncio. Non comunichiamo il nome, i messaggi né alcun dato dei ' +
      'bambini. Chi non vuole può scriverci in qualsiasi momento.') +
      elenco([
        'Vale per ogni famiglia, anche per chi ci scrive o ci telefona senza passare da questa pagina.',
        'Per chi ha risposto «Accetto», comunichiamo la visita fissata anche a Google, con l’identificativo anonimo ' +
          'del suo cookie: a Google non diamo né il numero né l’email.',
        'Chi ha risposto «No, grazie» e ci ha lasciato il numero su questa pagina: la sua visita non la comunichiamo, ' +
          'né a Meta né a Google.',
        'Chi risponde «No» nel riquadro ma non lascia il numero nel modulo, e poi ci scrive o ci telefona, per noi ' +
          'non ha fatto una scelta: non siamo in grado di riconoscere la sua risposta. Per questo basta dircelo.',
      ]),
  },
  {
    titolo: 'Come dire di no',
    // Le due strade (11/12/2026), testi approvati da Luigi: il «No» del riquadro che arriva alla scheda
    // (`crm/scelta-cookie.ts`) e la spunta «Non comunicare a Meta e Google» della segreteria (`crm/visita-fissata.ts`).
    corpo: p('Ai cookie: toccate «Cookie» in fondo alla pagina e scegliete «No». Da quel momento la pagina non manda più ' +
      'niente a Meta e a Google. Se da questo telefono avevate già inviato il modulo con «Accetto», il vostro «No» ' +
      'arriva anche a noi: le visite che fisserete da lì in poi non le comunichiamo né a Meta né a Google.') +
      p('Alla visita fissata comunicata a Meta e a Google, anche se ci avete scritto o telefonato senza passare da ' +
      'questa pagina: scriveteci a info@kidville.it o ditelo alla segreteria, anche su WhatsApp. Lo segniamo sulla ' +
      'vostra scheda e da quel momento non comunichiamo le vostre visite né a Meta né a Google. Una visita già ' +
      'comunicata non si può ritirare.'),
  },
  {
    titolo: 'I vostri diritti',
    corpo: p('In qualsiasi momento potete esercitare i diritti previsti dagli articoli 15-22 del GDPR:') +
      elenco([
        'accesso ai vostri dati;',
        'rettifica dei dati inesatti;',
        'cancellazione dei dati;',
        'limitazione e opposizione al trattamento;',
        'portabilità dei dati;',
        'revoca del consenso in qualsiasi momento, senza che ciò pregiudichi la liceità del trattamento effettuato ' +
          'prima della revoca;',
        'reclamo al Garante per la protezione dei dati personali (www.garanteprivacy.it — Piazza Venezia 11, 00187 Roma).',
      ]) +
      p('Le richieste si inviano a info@kidville.it e ricevono riscontro entro un mese dal ricevimento, ai sensi ' +
      'dell’art. 12 GDPR.'),
  },
]

/** `/visita/privacy`: testa, le otto sezioni, il ritorno al modulo, piè di pagina, riquadro e script del consenso. */
export function paginaInformativa(c: ContenutiVisita): string {
  const torna = `<p class="torna"><a class="bottone" href="/visita#modulo">Torna al modulo</a></p>`
  return testa(c, 'Kidville · Informativa della pagina delle visite', CSS_INFORMATIVA) + '<body>' +
    `<header class="testata"><a href="/visita">${logo(true)}</a></header>` +
    `<main class="informativa"><div class="dentro"><h1>Informativa della pagina delle visite</h1>` +
    SEZIONI.map((s) => `<section><h2>${e(s.titolo)}</h2>${s.corpo}</section>`).join('') +
    `<p class="data">Versione dell’11 dicembre 2026.</p>${torna}</div></main>` +
    piede(c, false) + bannerCookie() +
    `<script>${scriptConsenso(c.pixelId, c.googleId)}</script></body></html>`
}
