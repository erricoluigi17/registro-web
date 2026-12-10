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
 * Il banner dei cookie e il Pixel. `kvTraccia(...)` mette in coda gli eventi: partono solo se e quando si accetta.
 * Il cookie `kv_consenso` (si/no, 180 giorni) lo legge anche il server per la Conversions API.
 */
export function scriptConsenso(pixelId: string): string {
  return `(function(w,d){var ID=${JSON.stringify(pixelId)},b=d.getElementById('biscotti');` +
    `function letto(){var m=d.cookie.match(/(?:^|; )kv_consenso=(si|no)/);return m?m[1]:null}` +
    `function carica(){if(w.fbq)return;var n=w.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};` +
    `w._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];var t=d.createElement('script');t.async=!0;` +
    `t.src='https://connect.facebook.net/en_US/fbevents.js';d.head.appendChild(t);n('init',ID);n('track','PageView');` +
    `(w.kvCoda||[]).forEach(function(a){n.apply(null,a)});w.kvCoda=[]}` +
    `w.kvTraccia=function(){var a=[].slice.call(arguments);if(w.fbq)w.fbq.apply(null,a);else(w.kvCoda=w.kvCoda||[]).push(a)};` +
    `function scegli(v){d.cookie='kv_consenso='+v+'; Max-Age=15552000; Path=/; SameSite=Lax'+(location.protocol=='https:'?'; Secure':'');` +
    `b.className='biscotti';if(v=='si')carica()}` +
    `b.querySelector('.si').onclick=function(){scegli('si')};b.querySelector('.no').onclick=function(){scegli('no')};` +
    `var r=d.getElementById('rivedi-cookie');if(r)r.onclick=function(){b.className='biscotti aperto'};` +
    `var c=letto();if(c=='si')carica();else if(!c)b.className='biscotti aperto'})(window,document)`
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
  `['utm_source','utm_medium','utm_campaign','utm_content','utm_term','fbclid'].forEach(function(k){var v=Q.get(k);` +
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

/** In fondo a `/visita/grazie`: WhatsApp con sede ed età, e il «contatto» per Meta (solo se l'invio è riuscito). */
export const SCRIPT_GRAZIE =
  `(function(w,d){var q=new URLSearchParams(location.search),s=q.get('sede'),p=q.get('per'),r=q.get('r');${TESTO_WHATSAPP}` +
  `s=NOMI[s]?s:'';p=ETA[p]?p:'';[].forEach.call(d.querySelectorAll('a[data-whatsapp]'),function(a){wa(a,s,p);` +
  `a.addEventListener('click',function(){kvTraccia('track','Contact',{sede:s,eta:p})})});` +
  `if(r&&/^[0-9a-f-]{36}$/.test(r)&&location.hash!='#non-riuscito')kvTraccia('track','Lead',{sede:s,eta:p},{eventID:r})})(window,document)`
