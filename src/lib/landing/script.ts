/**
 * PAGINA DELLE VISITE · GLI SCRIPT DEL BROWSER, come stringhe da mettere dentro la pagina.
 *
 * Tetto: 8 KB in tutto (lo misura `__tests__/lib/landing/pagina.test.ts`). Niente librerie, niente file a parte:
 * il telefono che apre la pagina da dentro Instagram deve avere tutto con la prima risposta. Senza JavaScript la pagina
 * funziona lo stesso (il modulo posta da sé, la sede si sceglie dal menu); gli script aggiungono la sede e l'età del
 * link, il controllo del numero, il video al tocco, il pulsante fisso e il conteggio di Meta, che parte SOLO dopo
 * «Accetto».
 *
 * Sono scritti per i browser dentro le app (niente sintassi recente: `var`, `function`, nessun `?.`).
 */

/** In `<head>`: sede ed età del link diventano attributi di `<html>`, prima che la pagina si disegni. */
export const SCRIPT_TESTA =
  `(function(h,q){h.className+=' js';var s=q.get('sede'),p=q.get('per');` +
  `if(/^(giugliano|aversa|cesa|prova)$/.test(s)){h.setAttribute('data-sede',s);h.className+=' kv-s'}` +
  `if(/^(nido|infanzia|primaria)$/.test(p)&&!(s=='aversa'&&p=='primaria')){h.setAttribute('data-per',p);h.className+=' kv-p'}` +
  `})(document.documentElement,new URLSearchParams(location.search))`

/**
 * Il riquadro dei cookie, la domanda del modulo (la stessa scelta), il Pixel di Meta e il tag di Google.
 *
 * Il cookie `kv_consenso` (si/no, 180 giorni) ricorda la scelta; il server invece decide dal campo `cookie` del modulo.
 * Dopo «Accetto», in quest'ordine: `_ga` scritto da qui se manca (così parte anche con chi accetta e invia nello stesso
 * istante, e il server lo trova), poi il Pixel, poi Google col consenso dichiarato concesso e lo stesso id. «No» dopo
 * «Accetto» lo si dice a tutte e due le librerie, e Google smette di mandare (`ga-disable-<id>`).
 *
 * `kvTraccia('contatto' | 'whatsapp', {sede, eta}, id?)` è l'unica coda: parte solo se e quando si accetta, e la
 * traduce per Meta (`Lead`, `Contact`) e per Google coi nomi che Google Ads conosce già (`invio_modulo_contatti`,
 * `click_whatsapp`). Mai `form_start` né altri: li crea Analytics da sé (piano del 10/12/2026).
 *
 * Il riquadro si fa da parte quando il modulo è a vista e non c'è ancora una risposta: la domanda è lì.
 *
 * Il «No» dopo l'invio (regia, 11/12/2026): la pagina di grazie, se la scelta non è «No», tiene l'identificativo casuale
 * della richiesta nel cookie tecnico `kv_richiesta` (180 giorni, solo per le pagine `/visita`) con `kvRicorda(r)`.
 * Ogni «No», dal riquadro o dal modulo, lo manda a `POST /api/public/visita/ritiro` (nel corpo, mai nell'indirizzo), e
 * un «Accetto» dopo non manda niente. Il server controlla da sé che la scheda dica «sì».
 *
 * Il cookie si cancella solo quando la porta ha risposto (revisione finale, 11/12/2026): se la risposta non arriva o non
 * è buona (troppe richieste, un guasto) resta, e la prima pagina `/visita` aperta con la scelta «No» lo rimanda da sola.
 * 400 vuol dire un identificativo che la porta non accetterà mai: si cancella lo stesso. Senza risposta per la rete si
 * prova subito anche il beacon. Due invii dello stesso «No» non fanno danni: dopo il primo la scheda dice già «no».
 */
export function scriptConsenso(pixelId: string, googleId: string): string {
  return `(function(w,d){var ID=${JSON.stringify(pixelId)},GA=${JSON.stringify(googleId)},b=d.getElementById('biscotti'),` +
    `F=d.querySelectorAll('input[name=cookie]'),M=d.getElementById('modulo'),S=location.protocol=='https:'?'; Secure':'',f,g;` +
    `function letto(){var m=d.cookie.match(/(?:^|; )kv_consenso=(si|no)/);return m?m[1]:null}` +
    `var K='kv_richiesta=',KP='; Path=/visita; SameSite=Lax'+S;` +
    `w.kvRicorda=function(r){if(letto()!='no')d.cookie=K+r+'; Max-Age=15552000'+KP};` +
    `function ritira(){var m=d.cookie.match(/(?:^|; )kv_richiesta=([0-9a-f-]{36})/),u='/api/public/visita/ritiro',n=navigator,c;` +
    `if(!m)return;c=JSON.stringify({r:m[1]});function via(){d.cookie=K+'; Max-Age=0'+KP}` +
    `if(w.fetch)fetch(u,{method:'POST',body:c,keepalive:!0}).then(function(x){if(x.ok||x.status==400)via()})` +
    `.catch(function(){if(n.sendBeacon)n.sendBeacon(u,c)});else if(n.sendBeacon&&n.sendBeacon(u,c))via()}` +
    `function P(v){return{ad_storage:v,ad_user_data:v,ad_personalization:v,analytics_storage:v}}` +
    `function js(u){var t=d.createElement('script');t.async=!0;t.src=u;d.head.appendChild(t)}` +
    `function id(){var m=d.cookie.match(/(?:^|; )_ga=GA\\d\\.\\d\\.(\\d+\\.\\d+)(?:;|$)/);if(m)return m[1];` +
    `var v=(1e8+Math.floor(Math.random()*9e8))+'.'+Math.floor(new Date/1e3);d.cookie='_ga=GA1.1.'+v+'; Max-Age=63072000; Path=/; SameSite=Lax'+` +
    `(/\\.kidville\\.it$/.test(location.hostname)?'; Domain=.kidville.it':'')+S;return v}` +
    `function carica(){var c=id();f=w.fbq=function(){f.callMethod?f.callMethod.apply(f,arguments):f.queue.push(arguments)};` +
    `w._fbq=f;f.push=f;f.loaded=!0;f.version='2.0';f.queue=[];js('https://connect.facebook.net/en_US/fbevents.js');` +
    `f('init',ID);f('track','PageView');w.dataLayer=w.dataLayer||[];g=w.gtag=function(){w.dataLayer.push(arguments)};` +
    `g('consent','default',P('granted'));g('js',new Date);g('config',GA,{client_id:c});` +
    `js('https://www.googletagmanager.com/gtag/js?id='+GA);(w.kvCoda||[]).forEach(manda);w.kvCoda=[]}` +
    `function manda(a){var p=a[1];if(a[0]=='contatto'){f('track','Lead',p,{eventID:a[2]});g('event','invio_modulo_contatti',p)}` +
    `else{f('track','Contact',p);g('event','click_whatsapp',p)}}` +
    `w.kvTraccia=function(n,p,i){var a=[n,p,i];if(!f)(w.kvCoda=w.kvCoda||[]).push(a);else if(letto()=='si')manda(a)};` +
    `function segna(v){[].forEach.call(F,function(i){i.checked=i.value==v})}` +
    `function scegli(v){d.cookie='kv_consenso='+v+'; Max-Age=15552000; Path=/; SameSite=Lax'+S;b.className='biscotti';segna(v);if(v=='no')ritira();` +
    `w['ga-disable-'+GA]=v=='no';if(!f){if(v=='si')carica()}else{f('consent',v=='si'?'grant':'revoke');` +
    `g('consent','update',P(v=='si'?'granted':'denied'))}}` +
    `b.querySelector('.si').onclick=function(){scegli('si')};b.querySelector('.no').onclick=function(){scegli('no')};` +
    `[].forEach.call(F,function(i){i.onchange=function(){scegli(i.value)}});` +
    `var r=d.getElementById('rivedi-cookie');if(r)r.onclick=function(){b.className='biscotti aperto'};` +
    `var c=letto();if(c){segna(c);if(c=='si')carica();else ritira()}else b.className='biscotti aperto';` +
    `if(M&&w.IntersectionObserver)new IntersectionObserver(function(x){if(!letto())b.className='biscotti'+(x[0].isIntersecting?'':' aperto')})` +
    `.observe(M)})(window,document)`
}

/**
 * In fondo a `/visita`: la sede del link scelta nel menu (e `prova` aggiunta solo col link di collaudo), l'età del
 * link nel campo nascosto e nelle linguette della giornata, gli UTM dell'annuncio, il controllo del numero, il video
 * che parte solo al tocco e il pulsante fisso (dopo il pulsante dell'apertura, mai sopra il modulo).
 */
export const SCRIPT_VISITA =
  `(function(w,d){var h=d.documentElement,Q=new URLSearchParams(location.search),f=d.querySelector('form.kv'),` +
  `sel=f.querySelector('select[name=sede]'),s0=h.getAttribute('data-sede'),p0=h.getAttribute('data-per');` +
  `if(s0=='prova'){var o=d.createElement('option');o.value='prova';o.textContent='Sede di prova';sel.appendChild(o)}` +
  `if(s0)sel.value=s0;if(p0){f.querySelector('input[name=per]').value=p0;var g=d.getElementById('g-'+p0);if(g)g.checked=true}` +
  `['utm_source','utm_medium','utm_campaign','utm_content','utm_term','fbclid','gclid','gbraid','wbraid'].forEach(function(k){var v=Q.get(k);` +
  `if(v){var i=d.createElement('input');i.type='hidden';i.name=k;i.value=v.slice(0,200);f.appendChild(i)}});` +
  `f.addEventListener('submit',function(e){var c=f.querySelector('input[name=telefono]'),k=c.value.replace(/\\D/g,'');` +
  `if(k.slice(0,2)=='00')k=k.slice(2);if(k.length>10&&k.slice(0,2)=='39')k=k.slice(2);` +
  `if(k.length<9){e.preventDefault();c.parentNode.classList.add('sbagliato');c.focus();return}` +
  `c.parentNode.classList.remove('sbagliato');var b=f.querySelector('button[type=submit]');b.disabled=true;b.textContent='Invio…'});` +
  `w.addEventListener('pageshow',function(){var b=f.querySelector('button[type=submit]');b.disabled=false;b.textContent=b.getAttribute('data-testo')});` +
  `[].forEach.call(d.querySelectorAll('a[data-video]'),function(a){a.addEventListener('click',function(e){e.preventDefault();` +
  `var v=d.createElement('video');v.className='filmato';v.controls=true;v.setAttribute('playsinline','');v.preload='auto';` +
  `v.poster=a.getAttribute('data-copertina');v.src=a.getAttribute('href');a.parentNode.replaceChild(v,a);` +
  `v.play()})});` +
  `var fisso=d.getElementById('pulsante-fisso'),viste={};if('IntersectionObserver' in w){var ob=new IntersectionObserver(function(es){` +
  `es.forEach(function(x){viste[x.target.id]=x.isIntersecting});fisso.classList.toggle('visibile',viste['bottone-apertura']===false&&!viste.modulo)});` +
  `['bottone-apertura','modulo'].forEach(function(id){ob.observe(d.getElementById(id))})}})(window,document)`

/** Il testo già pronto del messaggio WhatsApp, con sede ed età quando ci sono. */
const TESTO_WHATSAPP =
  `var NOMI={giugliano:'Giugliano',aversa:'Aversa',cesa:'Cesa'},ETA={nido:'il nido',infanzia:"l'infanzia",primaria:'la primaria'};` +
  `function testoWa(s,p){return 'Buongiorno, vorrei prenotare una visita a Kidville'+(NOMI[s]?' '+NOMI[s]:'')+(ETA[p]?' per '+ETA[p]:'')+'.'}` +
  `function wa(a,s,p){a.href=a.href.split('?')[0]+'?text='+encodeURIComponent(testoWa(s,p))}`

/**
 * In fondo a `/visita/grazie`: WhatsApp con sede ed età, il «contatto» (solo se l'invio è riuscito) e il tocco su
 * WhatsApp. Il contatto parte una volta sola per richiesta: messo in coda, `r` si toglie dall'indirizzo, così un
 * ricaricamento non lo ripete. La sede di collaudo non conta niente, salvo con `t=1` (codice di prova di Meta).
 * Con un invio riuscito `r` si tiene anche per un «No» dato dopo (`kvRicorda`, nello script del consenso).
 */
export const SCRIPT_GRAZIE =
  `(function(w,d){var q=new URLSearchParams(location.search),s=q.get('sede'),p=q.get('per'),r=q.get('r'),` +
  `o=s!='prova'||q.get('t')=='1';${TESTO_WHATSAPP}` +
  `s=NOMI[s]||s=='prova'?s:'';p=ETA[p]?p:'';[].forEach.call(d.querySelectorAll('a[data-whatsapp]'),function(a){wa(a,s,p);` +
  `a.addEventListener('click',function(){if(o)kvTraccia('whatsapp',{sede:s,eta:p})})});` +
  `if(r&&/^[0-9a-f-]{36}$/.test(r)&&location.hash!='#non-riuscito'&&w.kvRicorda)kvRicorda(r);` +
  `if(o&&r&&/^[0-9a-f-]{36}$/.test(r)&&location.hash!='#non-riuscito'){kvTraccia('contatto',{sede:s,eta:p},r);q.delete('r');` +
  `var x=q.toString();history.replaceState(null,'',location.pathname+(x?'?'+x:'')+location.hash)}})(window,document)`
