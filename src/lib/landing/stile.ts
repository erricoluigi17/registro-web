/**
 * PAGINA DELLE VISITE · IL CSS, scritto a mano e messo dentro la pagina (niente file da scaricare a parte).
 *
 * È lo stile della landing dell'anno scorso sul sito (kidville.it/kidville-iscrizioni-26-27-aperte), misurato a 390 px
 * e ripreso fascia per fascia: fasce piene verdi, gialle e crema; titoli in Barlow Condensed maiuscolo; testi in Maven
 * Pro; pulsanti a pillola; campi del modulo a pillola col bordo verde. Niente carte bianche, niente riquadri, niente
 * tabelle a righe (regole del titolare). Colori del marchio: verde #006A5F, giallo #FDC400, crema #FEF1E4.
 *
 * Due ritocchi rispetto al sito, per la leggibilità (contrasto AA): il testo piccolo sulle fasce gialle e il testo dei
 * pulsanti gialli sono in un verde più scuro (#004d45); i titoli dei laboratori, gialli sul crema nel sito, qui sono
 * verdi. Senza JavaScript la pagina si legge tutta: linguette della giornata e avvisi (`:target`) vanno col solo CSS.
 */
import { SEDI_SLUG } from './contenuti'

const TITOLI = `KvBarlow,"Arial Narrow","Roboto Condensed",sans-serif`
const TESTO = `KvMaven,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif`

const BASE = `
@font-face{font-family:KvBarlow;src:url(/visita/barlow-condensed-400.woff2) format("woff2");font-weight:400;font-display:swap}
@font-face{font-family:KvBarlow;src:url(/visita/barlow-condensed-700.woff2) format("woff2");font-weight:700;font-display:swap}
@font-face{font-family:KvBarlow;src:url(/visita/barlow-condensed-800.woff2) format("woff2");font-weight:800;font-display:swap}
@font-face{font-family:KvMaven;src:url(/visita/maven-pro.woff2) format("woff2");font-weight:400 500;font-display:swap}
:root{--v:#006A5F;--vs:#004d45;--vh:#01544c;--g:#FDC400;--c:#FEF1E4;--ph:#5b8f88}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
html.js{scroll-behavior:smooth}
body{margin:0;background:var(--c);color:var(--v);font:500 16px/1.45 ${TESTO}}
img{max-width:100%;height:auto;display:block}
a{color:inherit}
h1,h2,h3,h4,.titoletto{font-family:${TITOLI};text-transform:uppercase;margin:0;font-weight:800}
p{margin:0}
section{padding:48px 0}
.dentro{max-width:600px;margin:0 auto;padding:0 20px}
:focus-visible{outline:3px solid var(--vs);outline-offset:3px}
.verde :focus-visible,.piede :focus-visible,.biscotti :focus-visible{outline-color:var(--g)}
.bottone{display:inline-block;border:0;border-radius:20px;padding:13px 26px;font:700 18px/1.1 ${TITOLI};text-transform:uppercase;letter-spacing:.2px;text-decoration:none;text-align:center;cursor:pointer;background:var(--vs);color:var(--g)}
.bottone.giallo{background:var(--g);color:var(--vs)}
.logo{width:min(74vw,300px);margin:0 auto}
.sindaco{width:auto}
.piede{background:var(--vs);color:#fff;font-size:13px;line-height:1.5;text-align:center;padding:22px 0 28px}
.piede.con-fisso{padding-bottom:100px}
.piede a,.piede button{color:#fff;text-decoration:underline;background:none;border:0;font:inherit;padding:0;cursor:pointer}
.unito{white-space:nowrap}
.biscotti{display:none;position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:30;max-width:460px;margin:0 auto;background:var(--vs);color:#fff;border-radius:20px;padding:14px 16px;box-shadow:0 8px 24px rgba(0,0,0,.3);font-size:14px;line-height:1.35}
.biscotti.aperto{display:flex;gap:12px;align-items:center;justify-content:space-between}
.biscotti a{color:#fff}
.biscotti div{display:flex;gap:8px;flex:0 0 auto}
.biscotti button{border:0;border-radius:20px;padding:10px 14px;font:700 17px/1 ${TITOLI};text-transform:uppercase;cursor:pointer}
.biscotti .si{background:var(--g);color:var(--vs)}
.biscotti .no{background:transparent;color:#fff;box-shadow:inset 0 0 0 2px #fff}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}*{transition:none!important}}
`

/** Una foto per sede nei momenti della giornata: quella della sede del link (`html[data-sede]`) prende il posto di quella di base. */
const FOTO_PER_SEDE = SEDI_SLUG.map((s) =>
  `html[data-sede=${s}] .momento[data-alt~=${s}] [data-foto=base]{display:none}` +
  `html[data-sede=${s}] .momento[data-alt~=${s}] [data-foto=${s}]{display:block}` +
  `html[data-sede=${s}] [data-recensione=${s}]{order:-1}`).join('\n')

const VISITA = `
.verde{background:var(--v);color:#fff}
.giallo-f{background:var(--g);color:var(--vs)}
.crema{background:var(--c);color:var(--v)}
.grande{font-size:clamp(40px,12.5vw,52px);line-height:1}
.sottotitolo{font:400 22px/1.1 ${TITOLI};text-transform:uppercase;margin-top:8px}

.apertura{background:url(/visita/casette.webp) 50% 0/min(100%,720px) auto no-repeat,linear-gradient(var(--vh),#006459 850px);color:#fff;text-align:center;padding:20px 0 56px}
.benvenuti{font:800 30px/1 ${TITOLI};text-transform:uppercase;letter-spacing:.5px}
.apertura .logo{margin:8px auto 6px}
.servizi{font:700 15px/1.2 ${TITOLI};text-transform:uppercase;letter-spacing:.3px}
.scena{display:flex;align-items:flex-end;justify-content:center;gap:6px;max-width:360px;margin:10px auto 0}
.scena .sindaco{height:min(56vw,230px);height:min(56vw,230px,30svh)}
.bollino{width:min(40vw,160px);height:auto;align-self:flex-start;filter:drop-shadow(0 4px 8px rgba(0,0,0,.2))}
.luoghi{font:700 20px/1.2 ${TITOLI};text-transform:uppercase;letter-spacing:.5px;margin-top:12px}
.apertura h1{color:var(--g);font-size:36px;line-height:1.05;max-width:340px;margin:8px auto 0}
.sotto{max-width:330px;margin:8px auto 0}
.apertura .bottone{margin-top:16px;padding:15px 30px;font-size:19px}
.video,.filmato{position:relative;display:block;width:min(80vw,310px);aspect-ratio:9/16;margin:40px auto 0;border-radius:24px;overflow:hidden;background:#00413a}
.video img{width:100%;height:100%;object-fit:cover}
.play{position:absolute;left:50%;top:50%;width:78px;height:78px;margin:-39px 0 0 -39px;border-radius:50%;background:var(--g);box-shadow:0 6px 18px rgba(0,0,0,.3)}
.play::after{content:"";position:absolute;left:31px;top:23px;border-style:solid;border-width:16px 0 16px 26px;border-color:transparent transparent transparent var(--vs)}
.filmato{background:#000}

.perche>.dentro>img{width:100%;border-radius:24px}
.perche h2{color:var(--g);font-size:32px;line-height:1.05;margin:30px 0 20px}
.punti{list-style:none;margin:0;padding:0;display:grid;gap:20px}
.punti li{display:grid;grid-template-columns:54px 1fr;gap:14px;align-items:start}
.tondo{width:54px;height:54px;border-radius:50%;background:var(--g);display:grid;place-items:center}
.tondo img{width:34px;height:34px}
.punti h3{color:var(--g);font-weight:700;font-size:21px;line-height:1.1;margin:3px 0 4px}

.invito .sindaco{width:170px;margin-bottom:18px}
.invito h2{font-weight:400}
.invito h2 strong{font-weight:800}
.invito p{font-size:18px;margin:14px 0 22px}
.invito.giallo-f h2{color:var(--v)}
.invito.verde .bottone{background:var(--g);color:var(--vs)}

.sedi{text-align:center}
.sedi h2{color:var(--g)}
.elenco-sedi{list-style:none;padding:0;margin:26px 0 0;display:grid;gap:16px;text-align:left}
.elenco-sedi li{display:grid;grid-template-columns:96px 1fr;gap:16px;align-items:center}
.miniatura{width:96px;height:96px;object-fit:cover;border-radius:18px}
.elenco-sedi h3{color:var(--g);font-weight:400;font-size:28px;line-height:1}
.elenco-sedi h3 strong{font-weight:800}
.gradi{font:400 18px/1.2 ${TITOLI};text-transform:uppercase;margin:4px 0 3px}
.elenco-sedi address{font-style:normal;font-size:14px;line-height:1.3}

.scorre{display:flex;gap:14px;overflow-x:auto;scroll-snap-type:x mandatory;-webkit-overflow-scrolling:touch;scrollbar-width:none;padding:0 max(20px,calc(50vw - 280px));scroll-padding:0 max(20px,calc(50vw - 280px))}
.scorre::-webkit-scrollbar{display:none}
.bambini{padding:40px 0}
.bambini figure{flex:0 0 min(78vw,320px);margin:0;scroll-snap-align:start}
.bambini img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:24px}
.bambini figcaption{margin-top:10px}

.metodo h2{color:var(--v);font-size:32px}
.metodo .testo{font-size:20px;margin-top:12px}
.giornata-titolo{color:var(--v);font-size:28px;margin:36px 0 14px}
.linguette{display:flex;flex-wrap:wrap;gap:8px}
.linguette input{position:absolute;opacity:0;width:1px;height:1px}
.linguette label{font:700 18px/1 ${TITOLI};text-transform:uppercase;padding:11px 18px;border-radius:20px;box-shadow:inset 0 0 0 2px var(--vs);cursor:pointer}
.linguette input:checked+label{background:var(--vs);color:var(--g)}
.linguette input:focus-visible+label{outline:3px solid var(--vs);outline-offset:3px}
html[data-sede=aversa] label[for=g-primaria]{display:none}
.pannelli{flex:0 0 calc(100% + 40px);min-width:0;margin:18px -20px 0}
.pannello{display:none}
#g-nido:checked~.pannelli [data-giornata=nido],#g-infanzia:checked~.pannelli [data-giornata=infanzia],#g-primaria:checked~.pannelli [data-giornata=primaria]{display:block}
.pannello .scorre{padding:0 20px;scroll-padding:0 20px}
.momento{flex:0 0 min(75vw,300px);scroll-snap-align:start}
.momento figure{margin:0}
.momento [data-foto]:not([data-foto=base]){display:none}
${FOTO_PER_SEDE}
.momento img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:20px}
.momento figcaption{font-size:13px;margin-top:6px}
.momento h4{color:var(--v);font-size:22px;line-height:1.05;margin:10px 0 4px}

.laboratori{text-align:center}
.lab{list-style:none;padding:0;margin:30px 0 0;display:grid;grid-template-columns:1fr 1fr;gap:28px 16px}
.lab li:last-child:nth-child(odd){grid-column:1/-1;justify-self:center;max-width:50%}
.lab img{width:72px;height:72px;margin:0 auto 8px}
.lab h3{font-size:22px;line-height:1.05}
.lab p{font-size:15px;margin-top:4px}

.genitori h2{color:var(--g);font-size:32px}
.google{list-style:none;padding:0;margin:18px 0 0;display:grid;grid-template-columns:1fr 1fr;gap:16px}
.google li{display:flex;flex-direction:column}
.voto{font:800 44px/1 ${TITOLI};color:var(--g)}
.google strong{font:700 19px/1.15 ${TITOLI};text-transform:uppercase;margin-top:6px}
.google li>span:last-child{font-size:14px;line-height:1.3;margin-top:2px}
.recensioni{display:flex;flex-direction:column;gap:30px;margin-top:30px}
.recensione{margin:0;position:relative;padding-top:38px}
.recensione::before{content:"\\201C";position:absolute;top:-12px;left:-4px;font:800 96px/1 ${TITOLI};color:var(--g)}
.recensione blockquote{margin:0;font-size:18px;line-height:1.45}
.recensione figcaption{margin-top:10px}
.recensione figcaption strong{display:block;font:700 19px/1.2 ${TITOLI};text-transform:uppercase;color:var(--g)}
.recensione figcaption span{display:block;font-size:14px;margin-top:2px}

.dubbi h2{font-size:32px;margin-bottom:10px}
.dubbi details{padding:14px 0}
.dubbi summary{list-style:none;cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:14px;font:700 22px/1.15 ${TITOLI};text-transform:uppercase}
.dubbi summary::-webkit-details-marker{display:none}
.dubbi summary::after{content:"+";flex:0 0 36px;height:36px;border-radius:50%;background:var(--v);color:var(--g);font:800 28px/36px ${TITOLI};text-align:center;transition:transform .2s}
.dubbi details[open] summary::after{transform:rotate(45deg)}
.dubbi details p{margin-top:10px;font-size:17px}
.dubbi video{display:block;width:min(70vw,280px);aspect-ratio:9/16;margin-top:14px;border-radius:20px;background:#000}

.posti{text-align:center;padding:44px 0}
.posti p{font:italic 400 30px/1.15 ${TITOLI}}
.posti strong{font-weight:800}

.come h2{color:var(--v);font-weight:400}
.come h2 strong{font-weight:800}
.passi{list-style:none;padding:0;margin:26px 0 0;display:grid;gap:18px}
.passi li{display:grid;grid-template-columns:48px 1fr;gap:12px;align-items:center}
.numero{font:800 64px/.9 ${TITOLI};color:var(--v)}
.passi p{font-size:19px}

.modulo{text-align:center}
form.kv{margin:28px auto 0;max-width:420px;text-align:left;display:grid;gap:12px}
.nascosta{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.kv input[type=text],.kv input[type=tel],.kv input[type=email],.kv select,.kv textarea{display:block;width:100%;height:59px;border:1px solid var(--v);border-radius:25px;background:#fff;color:var(--v);font:400 18px/1.2 ${TESTO};padding:7px 20px;-webkit-appearance:none;appearance:none;margin:0}
.kv textarea{height:117px;padding-top:16px;resize:vertical}
.kv ::placeholder{color:var(--ph);opacity:1}
.kv select{font-size:16px;padding-right:48px}
.kv select:invalid{color:var(--ph)}
.tendina{position:relative}
.tendina::after{content:"";position:absolute;right:22px;top:26px;border-style:solid;border-width:8px 7px 0;border-color:var(--v) transparent transparent;pointer-events:none}
.consenso{display:flex;gap:10px;align-items:flex-start;font-size:14px;line-height:1.45;margin-top:2px;cursor:pointer}
.consenso input{flex:0 0 auto;width:20px;height:20px;margin:1px 0 0;accent-color:var(--v)}
.scelta-cookie{border:0;margin:2px 0 0;padding:0;min-width:0}
.scelta-cookie legend{padding:0;margin-bottom:10px;font-size:15px;line-height:1.4}
.scelta-cookie label{position:relative;display:inline-block;width:calc(50% - 6px);vertical-align:top;cursor:pointer}
.scelta-cookie label+label{margin-left:12px}
.scelta-cookie input{position:absolute;left:50%;top:50%;width:1px;height:1px;margin:0;opacity:0}
.scelta-cookie span{display:flex;align-items:center;justify-content:center;min-height:52px;padding:8px 12px;border:2px solid var(--v);border-radius:25px;background:#fff;color:var(--v);font:700 20px/1.1 ${TITOLI};text-transform:uppercase;text-align:center}
.scelta-cookie input:checked+span{background:var(--v);color:#fff}
.scelta-cookie input:focus-visible+span{outline:3px solid var(--vs);outline-offset:3px}
.invia{display:block;width:100%;height:66px;border:0;border-radius:25px;background:var(--v);color:#fff;font:500 26px/1 ${TESTO};cursor:pointer;margin-top:4px}
.invia:disabled{opacity:.7}
.avviso{display:none;background:#fff;border-radius:20px;padding:12px 18px;color:#8a1c00;font-size:15px}
#modulo-errore:target{display:block}
.errore-numero{display:none;margin:6px 0 0 20px;color:#a3261a;font-size:14px}
.sbagliato .errore-numero{display:block}
.sbagliato input{border-color:#a3261a}
.esca{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}

.fisso{position:fixed;left:16px;right:16px;bottom:calc(14px + env(safe-area-inset-bottom));z-index:20;max-width:440px;margin:0 auto;padding:16px 20px;font-size:19px;box-shadow:0 6px 20px rgba(0,0,0,.28);transform:translateY(170%);visibility:hidden;transition:transform .25s,visibility .25s}
.fisso.visibile{transform:none;visibility:visible}
.biscotti.aperto~.fisso{display:none}

/* Tablet e computer. La pagina si pensa da telefono (lì arriva quasi tutto), ma da uno schermo largo non deve restare
   una colonna stretta in mezzo: le fasce si allargano come nella landing del sito, il telefono non cambia. */
@media (min-width:700px){
section{padding:64px 0}
h1,h2,.posti p{text-wrap:balance}
.dentro{max-width:760px}
.apertura{background:url(/visita/casette-larga.webp) 50% 100%/cover no-repeat,linear-gradient(var(--vh),#006459 850px)}
.perche>.dentro>img{max-width:560px;margin:0 auto}
.punti{grid-template-columns:1fr 1fr;gap:28px}
.invito .dentro{display:grid;grid-template-columns:160px 1fr;column-gap:32px;align-items:center;justify-items:start}
.invito .sindaco{grid-row:1/4;width:160px;margin:0}
.invito h2,.invito p,.invito .bottone{grid-column:2}
.invito p{margin:12px 0 18px}
.elenco-sedi{grid-template-columns:repeat(3,1fr);gap:20px;margin-top:36px}
.elenco-sedi li{grid-template-columns:1fr;align-items:start;gap:14px}
.miniatura{width:100%;height:auto;aspect-ratio:4/3;border-radius:24px}
.bambini{padding:56px 0}
.bambini .scorre{display:grid;grid-template-columns:repeat(3,1fr);gap:28px 20px;max-width:760px;margin:0 auto;padding:0 20px;overflow:visible}
.bambini figure{flex:none}
.pannelli{margin:22px 0 0;flex-basis:100%}
.pannello .scorre{display:grid;grid-template-columns:1fr 1fr;gap:28px 20px;padding:0;overflow:visible}
.momento{flex:none}
.lab{display:flex;flex-wrap:wrap;justify-content:center;gap:32px 20px}
.lab li{flex:0 0 calc((100% - 40px)/3)}
.lab li:last-child:nth-child(odd){max-width:none}
.google{grid-template-columns:repeat(2,minmax(0,260px))}
.recensioni{display:grid;grid-template-columns:1fr 1fr;gap:36px 40px;margin-top:36px}
.passi{grid-template-columns:repeat(3,1fr);gap:24px}
.passi li{grid-template-columns:1fr;align-items:start;gap:6px}
form.kv{max-width:640px;grid-template-columns:1fr 1fr;column-gap:14px}
.kv>*{grid-column:1/-1}
.kv>.mezzo{grid-column:auto}
}
@media (min-width:900px){
section{padding:80px 0}
.dentro{max-width:1180px}
.grande{font-size:64px}
.sottotitolo{font-size:26px}
.apertura{padding:56px 0 72px}
.apertura .dentro{display:grid;grid-template-columns:1fr 1fr;gap:48px;align-items:center}
.apertura .logo{width:380px}
.servizi{font-size:18px}
.scena{max-width:440px}
.scena .sindaco{height:300px}
.bollino{width:190px}
.luoghi{font-size:24px;margin-top:18px}
.apertura h1{font-size:54px;max-width:540px;margin:0 auto}
.sotto{max-width:460px;font-size:18px;margin-top:12px}
.apertura .bottone{font-size:21px}
.apertura .video{width:300px;margin-top:28px}
.perche .dentro{display:grid;grid-template-columns:minmax(0,460px) 1fr;gap:64px;align-items:center}
.perche>.dentro>img{max-width:none;margin:0}
.perche h2{font-size:48px;margin:0 0 28px}
.punti{grid-template-columns:1fr;gap:22px}
.punti p{font-size:17px}
.invito .dentro{grid-template-columns:200px 1fr auto;column-gap:48px}
.invito .sindaco{grid-row:1/3;width:200px}
.invito h2{grid-row:1;align-self:end}
.invito p{grid-row:2;align-self:start;margin:12px 0 0;font-size:20px}
.invito .bottone{grid-column:3;grid-row:1/3;align-self:center;padding:16px 34px;font-size:21px}
.elenco-sedi{gap:32px}
.elenco-sedi h3{font-size:34px}
.gradi{font-size:20px}
.elenco-sedi address{font-size:16px}
.bambini{padding:72px 0}
.bambini .scorre{max-width:1180px;gap:36px 28px}
.bambini figcaption{font-size:18px}
.metodo h2{font-size:48px}
.metodo .testo{font-size:22px;max-width:820px}
.giornata-titolo{font-size:34px;margin-top:48px}
.pannello .scorre{grid-template-columns:repeat(3,1fr);gap:36px 28px}
.lab{gap:40px 24px}
.lab li{flex-basis:calc((100% - 72px)/4)}
.lab img{width:88px;height:88px}
.lab h3{font-size:26px}
.lab p{font-size:16px}
.genitori h2{font-size:48px}
.recensioni{gap:48px 64px;margin-top:44px}
.recensione blockquote{font-size:19px}
.dubbi .dentro{display:grid;grid-template-columns:minmax(0,340px) 1fr;column-gap:64px;align-items:start}
.dubbi h2{font-size:48px;line-height:1.05;margin:6px 0 0}
.dubbi summary{font-size:26px}
.dubbi details p{font-size:18px}
.posti .dentro{max-width:1000px}
.posti p{font-size:40px}
.passi{gap:40px}
.numero{font-size:88px}
.passi p{font-size:21px}
form.kv{max-width:760px}
}
`

const GRAZIE = `
body{display:flex;flex-direction:column;min-height:100vh;min-height:100svh}
main.grazie{flex:1}
.grazie{background:url(/visita/casette.webp) 50% 0/min(100%,720px) auto no-repeat,linear-gradient(var(--vh),#006459 850px);color:#fff;text-align:center;padding:28px 0 56px}
.grazie .logo{width:min(56vw,220px)}
.grazie .sindaco{height:220px;margin:18px auto 0}
.grazie h1{color:var(--g);font-size:64px;line-height:1;margin-top:12px}
.grazie p{font-size:18px;max-width:340px;margin:12px auto 0}
.grazie h2{color:var(--g);font-weight:700;font-size:24px;margin-top:30px}
.grazie .bottone{margin-top:14px}
.grazie a:not(.bottone){color:#fff}
.grazie a[href^="tel:"]{white-space:nowrap}
.grazie video{display:block;width:min(80vw,310px);aspect-ratio:9/16;margin:20px auto 0;border-radius:24px;background:#000}
#non-riuscito{display:none}
#non-riuscito h1{font-size:40px}
#non-riuscito:target{display:block}
#non-riuscito:target~.riuscito{display:none}
@media (min-width:700px){.grazie{background:url(/visita/casette-larga.webp) 50% 100%/cover no-repeat,linear-gradient(var(--vh),#006459 850px)}}
`

export const CSS_VISITA = (BASE + VISITA).replace(/\n+/g, '\n').trim()
export const CSS_GRAZIE = (BASE + GRAZIE).replace(/\n+/g, '\n').trim()

/** `/visita/privacy`: una colonna di testo da leggere, sotto la fascia verde col logo. */
const INFORMATIVA = `
.testata{background:var(--vh);padding:22px 20px}
.testata .logo{width:min(56vw,220px)}
.informativa{padding:32px 0 48px}
.informativa h1{font-size:40px;line-height:1;margin-bottom:8px}
.informativa section{padding:22px 0 0}
.informativa h2{font-size:24px;line-height:1.1;margin-bottom:8px}
.informativa p+p,.informativa ul+p,.informativa p+ul{margin-top:10px}
.informativa ul{margin:0;padding-left:20px}
.informativa li+li{margin-top:6px}
.informativa .data{margin-top:28px;font-size:14px}
.informativa .torna{margin-top:20px;text-align:center}
`
export const CSS_INFORMATIVA = (BASE + INFORMATIVA).replace(/\n+/g, '\n').trim()
