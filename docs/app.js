// The Rimineser F.P. – app della squadra (PWA + Firebase)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, signOut, updateProfile, GoogleAuthProvider, signInWithPopup } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, collection, onSnapshot, setDoc, updateDoc, deleteDoc, deleteField, addDoc, getDoc, query, orderBy, limit, serverTimestamp, increment, arrayUnion, arrayRemove } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';
import * as CFG from './firebase-config.js';
const firebaseConfig = CFG.firebaseConfig;
const DEMO = firebaseConfig.apiKey === 'demo';
const MSG_URL = 'https://www.gstatic.com/firebasejs/12.19.0/firebase-messaging.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const val = (f, n) => (f.elements[n]?.value ?? '').trim();

if (!firebaseConfig.apiKey || firebaseConfig.apiKey.startsWith('INCOLLA')) {
  $('#root').innerHTML = `<div class="login"><img src="icons/logo-256.png" alt="Logo The Rimineser F.P." width="220" height="220"><h1>Quasi pronta!</h1><p style="max-width:380px;text-align:center">Manca la configurazione di Firebase: apri il file <b>firebase-config.js</b> e incolla i dati del tuo progetto, come spiegato nella guida.</p></div>`;
  throw new Error('firebase-config.js non compilato');
}

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
let fs;
try { fs = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
catch (_) { fs = initializeFirestore(app, {}); }
const D = p => doc(fs, p);
const C = p => collection(fs, p);

/* ---------- stato ---------- */
const S = { phase:'loading', uid:null, authName:'', coach:false, admin:false, config:{}, me:null, posts:[], events:[], players:{}, rsvp:{}, votes:{},
  tab:'home', fe:null, fsEvents:[], leagueDef:null, ltab:'classifica', lround:null, draft:null, loaded:new Set(), slow:false, pending:false, login:'in' };
let baseSubs = [], memberSubs = [], memberOn = false, meOn = false, installEvt = null, regName = '', regCat = 'giocatore';

const MODS = {
  '2-3-1':[[50,89,'POR'],[30,69,'DIF'],[70,69,'DIF'],[15,46,'CEN'],[50,48,'CEN'],[85,46,'CEN'],[50,20,'ATT']],
  '3-2-1':[[50,89,'POR'],[17,67,'DIF'],[50,70,'DIF'],[83,67,'DIF'],[31,45,'CEN'],[69,45,'CEN'],[50,20,'ATT']],
  '3-1-2':[[50,89,'POR'],[17,67,'DIF'],[50,70,'DIF'],[83,67,'DIF'],[50,47,'CEN'],[30,22,'ATT'],[70,22,'ATT']],
  '2-2-2':[[50,89,'POR'],[30,69,'DIF'],[70,69,'DIF'],[30,46,'CEN'],[70,46,'CEN'],[30,22,'ATT'],[70,22,'ATT']],
  '2-1-2-1':[[50,89,'POR'],[30,71,'DIF'],[70,71,'DIF'],[50,56,'CEN'],[20,40,'CEN'],[80,40,'CEN'],[50,19,'ATT']]
};
const ROLES = ['Portiere','Difensore','Centrocampista','Attaccante','Jolly'];
const CATS = [['mister','Mister','Mister'],['capitano','Capitano','Capitano'],['giocatore','Giocatori','Giocatore'],['allenatore','Allenatori','Allenatore'],['preparatore','Preparatori atletici','Preparatore atletico'],['dirigente','Dirigenza','Dirigente'],['social','Social media manager','Social media manager'],['pubblico','Pubblico','Pubblico / tifoso']];
const catOf = id => S.players[id]?.cat || 'giocatore';
const STAFFCATS = ['mister','capitano','preparatore','social'];   // le assegna solo l'amministratore
const isPl = id => ['giocatore','capitano'].includes(catOf(id));
const catSel = (v, all = S.admin) => `<select name="cat">${CATS.filter(([k])=>all||!STAFFCATS.includes(k)||k===v).map(([k,,l])=>`<option value="${k}" ${(v||'giocatore')===k?'selected':''}>${l}</option>`).join('')}</select>`;
const getLus = e => Array.isArray(e?.lineups) ? e.lineups : (e?.lineup ? [{name:'Formazione 1', ...e.lineup}] : []);
const blankLu = n => ({name:'Formazione '+n, module:'2-3-1', slots:Array(7).fill(''), bench:[], tactic:'', published:false});
const LAB = { si:'Presente', forse:'Forse', no:'Assente' };
const evT = e => new Date((e.date||'1970-01-01')+'T'+(e.time||'00:00')).getTime();
// Ritrovo: per le partite sempre 45 minuti prima dell'inizio; per gli altri eventi quello inserito (events.meet)
const MEET_MATCH_MIN = 45;
const hmMinus = (t, min) => { const m = /^(\d{1,2})[:.](\d{2})$/.exec(t||''); if (!m) return ''; const x = ((+m[1])*60 + (+m[2]) - min + 1440) % 1440; return String(Math.floor(x/60)).padStart(2,'0')+':'+String(x%60).padStart(2,'0'); };
const meetOf = e => e.type==='partita' ? hmMinus(e.time, MEET_MATCH_MIN) : (e.meet||'');
const timesTxt = e => [meetOf(e) && 'Ritrovo '+meetOf(e), e.time && 'inizio '+e.time].filter(Boolean).join(' · ');
// Formazioni bloccate per sempre 5 ore dopo l'inizio della partita (anche per l'amministratore): events.lockAt in ms (lo impongono le regole).
// Fino ad allora le cambiano Capitano/admin e chi sta facendo lo scouting (cambi a fine primo tempo, sostituzioni…).
const LU_LOCK_MS = 5*3600*1000;
const kickMs = e => e.date ? new Date(e.date+'T'+(e.time||'23:59')).getTime() : NaN;
const luLocked = e => !!e && e.type==='partita' && Date.now() >= Math.min(isNaN(kickMs(e)) ? Infinity : kickMs(e) + LU_LOCK_MS, e.lockAt||Infinity);
const lockAtFor = e => { const k = kickMs(e); return isNaN(k) ? Date.now() + 400*86400000 : k + LU_LOCK_MS; };
const isUp = e => evT(e) > Date.now() - 3*36e5;
const upcoming = () => S.events.filter(isUp).sort((a,b)=>evT(a)-evT(b));
const past = () => S.events.filter(e=>!isUp(e)).sort((a,b)=>evT(b)-evT(a));
const fmtD = (e,o) => { const [y,m,d]=(e.date||'').split('-').map(Number); return y ? new Date(y,m-1,d).toLocaleDateString('it-IT', o||{weekday:'short',day:'numeric',month:'short'}) : ''; };
const evName = e => e.type==='partita' ? 'vs '+(e.opponent||'Avversario') : 'Allenamento';
const nameOf = id => isAdminId(id) ? (S.players[id+'_g']?.name || 'Amministratore') : (S.players[id]?.name || 'Giocatore');
const short = n => n.split(' ')[0];
const roster = () => Object.keys(S.players).filter(id=>S.players[id].approved && !isAdminId(id)).sort((a,b)=>((+S.players[a].number)||999)-((+S.players[b].number)||999)||nameOf(a).localeCompare(nameOf(b)));
const squad = () => roster().filter(isPl);
const pendingP = () => Object.keys(S.players).filter(id=>!S.players[id].approved && !S.players[id].rejected && !isAdminId(id));
const ans = (id,eid) => S.rsvp[id]?.answers?.[eid] || '';
// Un giocatore può venire a un evento "come dirigenza" (in panchina senza giocare): rsvp/{id}.roles[eid] = 'dirigente'.
const roleAt = (id,eid) => S.rsvp[id]?.roles?.[eid] || '';
const catAt = (id,eid) => isPl(id) && roleAt(id,eid)==='dirigente' ? 'dirigente' : catOf(id);
const plAt = (id,eid) => ['giocatore','capitano'].includes(catAt(id,eid));
// L'amministratore ha due profili: "Amministratore" (account) e il suo profilo giocatore (id = uid + "_g").
const gid = () => S.uid + '_g';
const isAdminId = id => (S.config.coaches||[]).includes(id);
let mode = 'admin'; try { mode = localStorage.getItem('rim-mode') || 'admin'; } catch(_) {}
const asAdmin = () => S.admin && mode !== 'player';
const actId = () => S.admin ? gid() : S.uid;   // chi risponde alle presenze / profilo giocatore
const mine = id => id === S.uid || (S.admin && id === gid());
// Etichette: "mister" e "capitano" (assegnate dall'amministratore). Comunicazioni: mister, capitano, admin. Formazioni: capitano, admin.
const canPost = () => S.admin || STAFFCATS.includes(S.players[S.uid]?.cat);      // comunicazioni: Mister, Capitano, Preparatore, Social, admin
const canLineup = () => S.admin || ['capitano','mister'].includes(S.players[S.uid]?.cat);   // formazioni: Mister, Capitano, admin
const tagLabel = id => STAFFCATS.includes(catOf(id)) ? ` <span class="chip tag">${CATS.find(c=>c[0]===catOf(id))[2]}</span>` : '';
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

let tt;
function toast(m){ const t=$('#toast'); t.textContent=m; t.classList.add('on'); clearTimeout(tt); tt=setTimeout(()=>t.classList.remove('on'),2800); }
async function write(fn, ok){
  try { await fn(); if (ok) toast(ok); return true; }
  catch(e){ console.error(e); toast(e?.code==='permission-denied' ? 'Non hai il permesso per questa operazione.' : e?.code==='unavailable' ? 'Sei offline: riprova quando torna la rete.' : 'Salvataggio non riuscito, riprova.'); return false; }
}

/* ---------- dati ---------- */
function stop(list){ list.forEach(u=>{ try{u()}catch(_){} }); list.length = 0; }
function watch(list, key, ref, cb, onErr){
  const t = setTimeout(()=>{ S.slow = true; draw(); }, 10000);
  list.push(onSnapshot(ref, s=>{ clearTimeout(t); S.slow=false; cb(s); S.loaded.add(key); draw(); },
    e=>{ clearTimeout(t); console.error(key, e); S.loaded.add(key); if (onErr && onErr(e)) { draw(); return; } if (e.code!=='permission-denied') S.slow = true; draw(); }));
}
// Dati del campionato: li aggiorna da solo il robot sul server; l'app li ricontrolla spesso.
let lastLeague = '';
function loadLeague(){ fetch('campionato.json?t='+Date.now(), {cache:'no-store'}).then(r=>r.text()).then(t=>{ if (t===lastLeague) return; lastLeague = t; S.leagueDef = JSON.parse(t); mergeEvents(); draw(); }).catch(()=>{}); }
loadLeague(); setInterval(loadLeague, 10*60*1000);
document.addEventListener('visibilitychange', ()=>{ if (document.visibilityState==='visible') loadLeague(); });
// Le nostre partite di campionato diventano eventi del calendario in automatico (id "uisp-<giornata>").
function mergeEvents(){
  const L = S.leagueDef, virt = {};
  if (L) for (const r of L.rounds||[]) for (const m of r.matches||[]) {
    const home = isUs(m.home); if (!home && !isUs(m.away)) continue; if (!m.date && m.hg==null) continue;   // senza data solo se già giocata
    virt['uisp-'+r.n] = {id:'uisp-'+r.n, uisp:r.n, type:'partita', date:m.date||'', time:m.time||'', opponent:home?m.away:m.home, location:m.field?'Campo '+m.field:'', home,
      result: m.hg!=null ? {us: home?m.hg:m.ag, them: home?m.ag:m.hg} : null, notes:`${r.n}ª giornata campionato UISP`};
  }
  const out = S.fsEvents.map(e=>{ const v = virt[e.id]; if (!v) return e; delete virt[e.id];
    return {...e, uisp:v.uisp, type:'partita', date:v.date, time:v.time, opponent:v.opponent, location:v.location||e.location, home:v.home, result:v.result||e.result||null, notes:e.notes||v.notes}; });
  S.events = out.concat(Object.values(virt));
  if (S.scout && scMine(S.scout)) liveSync();   // formazione cambiata: la diretta si aggiorna
}
const toMap = s => Object.fromEntries(s.docs.map(d=>[d.id, d.data()]));
function startMember(){
  if (memberOn) return; memberOn = true;
  presenceOn(true);
  if (!viewCounted) { viewCounted = true; setTimeout(countView, 0); }
  let tokChecked = false;
  watch(memberSubs, 'mytok', D('tokens/'+S.uid), s=>{ S.myTok = s.exists() ? s.data() : null; if (!tokChecked) { tokChecked = true; refreshPush(); } });
  watch(memberSubs, 'calup', D('uploads/calendar'), s=>{ S.calUp = s.exists() ? s.data() : null; }, ()=>true);   // stato del calendario caricato dall'app
  watch(memberSubs, 'posts', query(C('posts'), orderBy('createdAt','desc'), limit(60)), s=>{ S.posts = s.docs.map(d=>({id:d.id, ...d.data()})); });
  watch(memberSubs, 'events', C('events'), s=>{ S.fsEvents = s.docs.map(d=>({id:d.id, ...d.data()})); mergeEvents(); });
  watch(memberSubs, 'players', C('players'), s=>{ S.players = toMap(s); ensureAdminPlayer(); });
  watch(memberSubs, 'rsvp', C('rsvp'), s=>{ S.rsvp = toMap(s); ensureAdminPlayer(); });
  watch(memberSubs, 'votes', C('votes'), s=>{ S.votes = toMap(s); });
}
// L'amministratore è anche un iscritto come gli altri (di base giocatore): se non ha ancora la scheda, la creo.
let adminFixed = false;
function ensureAdminPlayer(){
  if (!S.admin || adminFixed || !S.loaded.has('players') || !S.loaded.has('rsvp')) return;
  adminFixed = true;
  const g = gid(), old = S.players[S.uid];
  if (!S.players[g]) write(()=>setDoc(D('players/'+g), {name:(old&&old.name)||S.authName, number:(old&&old.number)||'', cat:'giocatore', approved:true, owner:S.uid, createdAt:Date.now()}));
  if (old) write(()=>deleteDoc(D('players/'+S.uid)));
  // il profilo giocatore dell'amministratore non deve chiamarsi "Amministratore"
  const pg = S.players[g]; if (pg && /amministratore/i.test(pg.name||'')) write(()=>updateDoc(D('players/'+g), {name:'Giacomo Lucidi'}));
  const r = S.rsvp[S.uid]; if (r && r.answers && Object.keys(r.answers).length && !S.rsvp[g]) write(()=>setDoc(D('rsvp/'+g), {answers:{...r.answers}}));
}
function stopMember(){ stop(memberSubs); memberOn = false; presenceOn(false); watchPresence(false); S.loaded = new Set(['team']); }
function watchMe(){
  if (meOn) return; meOn = true;
  watch(baseSubs, 'me', D('players/'+S.uid), async s=>{
    if (!s.exists()) { S.me = null; S.phase = 'pending';
      if (await write(()=>setDoc(D('players/'+S.uid), { name:S.authName, number:'', cat:regCat||'giocatore', approved:false, createdAt:Date.now() }))) pingRobot();
      return; }
    S.me = s.data();
    if (S.me.rejected && !S.me.approved) { S.coach = false; S.phase = 'rejected'; stopMember(); return; }
    if (S.me.approved) { S.coach = true; S.phase = 'app'; startMember(); } else { S.coach = false; S.phase = 'pending'; stopMember(); }
  });
}
onAuthStateChanged(auth, u=>{
  stop(baseSubs); stopMember(); meOn = false;
  Object.assign(S, { posts:[], events:[], players:{}, rsvp:{}, votes:{}, config:{}, me:null, coach:false, draft:null, loaded:new Set() });
  if (!u) { S.uid = null; S.phase = 'login'; draw(); return; }
  S.uid = u.uid; S.authName = u.displayName || regName || (u.email||'').split('@')[0]; S.phase = 'loading'; draw();
  watch(baseSubs, 'team', D('config/team'), s=>{
    if (!s.exists()) { S.config = {}; S.coach = S.admin = false; S.phase = 'setup'; stopMember(); return; }
    // Tutti gli iscritti approvati hanno gli stessi diritti (S.coach = può modificare); l'amministratore in più approva gli iscritti.
    S.config = s.data(); S.admin = (S.config.coaches||[]).includes(S.uid); S.coach = S.admin;
    if (S.admin) { S.phase = 'app'; startMember(); } else watchMe();
  }, e=>{ if (e.code==='permission-denied') { watchMe(); return true; } });   // in attesa/rifiutato: config/team è off-limits, decide il profilo
});

/* ---------- chi è online ---------- */
// Ogni app aperta (e visibile) scrive presence/<uid> = ora del server ogni minuto; chiudendo o nascondendo l'app lo toglie.
// Nessuno può leggere presence (regole): il robot conta ogni minuto i battiti degli ultimi 3 minuti e pubblica solo il numero
// in stats/online, che la Rosa legge mentre è aperta.
let beatTimer = null, presSub = null;
const beat = () => { if (S.phase==='app' && S.uid && document.visibilityState==='visible') setDoc(D('presence/'+S.uid), {at: serverTimestamp()}).catch(()=>{}); };
function presenceOn(on){
  if (on && !beatTimer) { beat(); beatTimer = setInterval(beat, 60*1000); }
  if (!on && beatTimer) { clearInterval(beatTimer); beatTimer = null; }
}
function presenceOff(){ presenceOn(false); if (S.uid) return deleteDoc(D('presence/'+S.uid)).catch(()=>{}); }
document.addEventListener('visibilitychange', ()=>{ if (S.phase!=='app') return; if (document.visibilityState==='visible') presenceOn(true); else presenceOff(); });
addEventListener('pagehide', ()=>{ if (S.phase==='app') presenceOff(); });
function watchPresence(on){
  if (on && !presSub) presSub = onSnapshot(D('stats/online'), s=>{ S.online = s.exists() ? s.data().n : null; if (S.tab==='rosa') draw(); }, ()=>{});
  if (!on && presSub) { presSub(); presSub = null; }
}
// il conteggio arriva dal robot (ogni minuto): chi sta guardando la Rosa è online di sicuro, quindi almeno 1
const onlineCount = () => typeof S.online === 'number' ? Math.max(1, S.online) : null;

/* ---------- visualizzazioni (solo conteggi, nessun nome né orario) ---------- */
// Un'apertura = l'app viene chiusa e poi riaperta. Ricaricare la pagina NON conta: sessionStorage resta finché l'app
// (o la scheda) è aperta e si svuota solo quando viene chiusa.
// stats/views-AAAA-MM = {total, dGG, day: ultimo giorno incrementato} (giorno di Roma); le regole permettono solo +1 e la lettura solo all'amministratore.
const romeDate = (d=new Date()) => new Intl.DateTimeFormat('en-CA', {timeZone:'Europe/Rome', year:'numeric', month:'2-digit', day:'2-digit'}).format(d);
let viewCounted = false;
function countView(){
  if (DEMO || S.phase!=='app' || S.admin) return;   // l'amministratore non conta, né da Amministratore né dal suo profilo giocatore
  try { if (sessionStorage.getItem('rim-view')) return; sessionStorage.setItem('rim-view', '1'); } catch(_) {}
  const [y,m,d] = romeDate().split('-');
  setDoc(D(`stats/views-${y}-${m}`), { total: increment(1), ['d'+d]: increment(1), day: 'd'+d }, { merge:true }).catch(()=>{});
}
async function loadViews(){
  const now = new Date(), out = [];
  for (let i = 0; i < 2; i++) {   // mese corrente + precedente (per "Ieri" il primo del mese)
    const [y,m] = romeDate(new Date(now.getFullYear(), now.getMonth()-i, 15)).split('-');
    const s = await getDoc(D(`stats/views-${y}-${m}`)).catch(()=>null);
    out.push({ y, m, data: s && s.exists() ? s.data() : {} });
  }
  S.views = { at: Date.now(), months: out }; draw();
}
function vViews(){
  if (!S.views || Date.now() - S.views.at > 5*60*1000) { if (!S.viewsLoading) { S.viewsLoading = true; loadViews().finally(()=>{ S.viewsLoading = false; }); } }
  const V = S.views; if (!V) return `<section class="card"><span class="lab">VISUALIZZAZIONI</span><span class="mute">Caricamento…</span></section>`;
  const [, , d] = romeDate().split('-'), [, , dy] = romeDate(new Date(Date.now()-86400000)).split('-');
  const cur = V.months[0].data, prevM = V.months[1].data, sameMonth = dy <= d;
  const today = cur['d'+d]||0, yest = sameMonth ? (cur['d'+dy]||0) : (prevM['d'+dy]||0);
  const days = Array.from({length:+d}, (_,i)=>cur['d'+String(i+1).padStart(2,'0')]||0), max = Math.max(1, ...days);
  return `<section class="card"><span class="lab">VISUALIZZAZIONI</span><span class="mute">Quante volte è stata aperta l'app dagli iscritti (le tue aperture non contano). Solo numeri: nessun nome e nessun orario.</span>
    <div class="row" style="gap:8px">${[['Oggi',today],['Ieri',yest],['Questo mese',cur.total||0]].map(([l,n])=>`<div class="vstat"><b>${n}</b><span>${l}</span></div>`).join('')}</div>
    <div class="vbars" role="img" aria-label="Aperture per giorno di questo mese">${days.map((n,i)=>`<i style="height:${Math.round(n/max*100)}%" title="${i+1}: ${n}"></i>`).join('')}</div></section>`;
}

/* ---------- pezzi di interfaccia ---------- */
const icoPlus = '<svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
function counts(eid){ const r={si:0,forse:0,no:0,none:0}; squad().filter(id=>plAt(id,eid)).forEach(id=>{ r[ans(id,eid)||'none']++; }); return r; }
function rsvpBtns(eid){ if (asAdmin()) return `<div style="display:flex;flex-direction:column;gap:8px"><span class="mute">Sei in modalità Amministratore: per segnarti alle presenze passa al tuo profilo giocatore.</span><button class="sec" data-act="mode">⇄ Passa a Giocatore</button></div>`; const my=ans(actId(),eid);
  const dir = roleAt(actId(),eid)==='dirigente' && my==='si', sel = v => my===v && !(v==='si' && dir);
  return `<div class="btns">${['si','forse','no'].map(v=>`<button class="b ${sel(v)?v:''}" aria-pressed="${sel(v)}" data-act="rsvp" data-e="${esc(eid)}" data-v="${v}">${LAB[v]}</button>`).join('')}</div>${dirBtn(eid, dir)}`; }
// Tasto più piccolo sotto Presente/Forse/Assente, solo per giocatori/capitano: un tocco = presente come dirigenza (in panchina senza giocare)
const icoBench = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11h16M6 11V7h12v4M5 11v7M19 11v7M8 15h8"/></svg>';
function dirBtn(eid, on){
  if (!isPl(actId())) return '';
  return `<button class="b bdir ${on?'on':''}" aria-pressed="${on}" data-act="asDir" data-e="${esc(eid)}">${icoBench}${on?'Presente come dirigenza ✓':'Presente come dirigenza'}</button>`;
}
function bar(eid, compact){ const c=counts(eid), n=Math.max(1,c.si+c.forse+c.no+c.none);   // compact: solo la barra (Bacheca)
  return `<div class="bar" aria-hidden="true"><i style="width:${c.si/n*100}%;background:var(--ok)"></i><i style="width:${c.forse/n*100}%;background:var(--may)"></i><i style="width:${c.no/n*100}%;background:var(--ink)"></i></div>${compact?'':`
  <div class="mute">Giocatori: ${c.si} present${c.si===1?'e':'i'} · ${c.forse} forse · ${c.no} assenti · ${c.none} senza risposta${(()=>{ const o=roster().filter(id=>!plAt(id,eid)&&ans(id,eid)==='si').length; return o?` · +${o} tra staff e pubblico`:''; })()}</div>`}`; }
function attendees(e, live){
  const chip = (id,cls) => live && S.coach ? `<button class="chip ${cls}" data-act="cyc" data-id="${esc(id)}" data-e="${esc(e.id)}" aria-label="Cambia risposta di ${esc(nameOf(id))}">${esc(nameOf(id))}</button>` : `<span class="chip ${cls}">${esc(nameOf(id))}</span>`;
  const r = roster(); if (!r.length) return '<p class="mute">Nessuno in rosa.</p>';
  const no = [], none = [];
  // prima i presenti (e forse) di tutte le categorie; "Preparatori atletici" sempre visibile, anche se vuota
  const top = CATS.map(([k,pl])=>{ const ids=r.filter(id=>catAt(id,e.id)===k); if (!ids.length && k!=='preparatore') return '';
    const si=[], fo=[]; ids.forEach(id=>{ const a=ans(id,e.id); (a==='si'?si:a==='forse'?fo:a==='no'?no:none).push(id); });
    return `<div><div class="row sp"><b>${pl}</b><span class="mute">${ids.length?`${si.length} present${si.length===1?'e':'i'}${fo.length?' · '+fo.length+' forse':''}`:''}</span></div>
      <div class="names">${si.map(id=>chip(id,'si')).join('')}${fo.map(id=>chip(id,'forse')).join('')}${si.length||fo.length?'':`<span class="mute">${ids.length?'Nessuno ancora':'Nessuno in questa categoria'}</span>`}</div></div>`; }).join('');
  // poi, in fondo, tutti gli assenti e tutti quelli che non hanno ancora risposto
  return top
    + (no.length?`<details><summary>Assenti (${no.length})</summary><div class="names">${no.map(id=>chip(id,'no')).join('')}</div></details>`:'')
    + (none.length?`<details><summary>Non hanno ancora risposto (${none.length})</summary><div class="names">${none.map(id=>chip(id,'')).join('')}</div></details>`:'');
}
function pitch(lu, sm){
  const pos = MODS[lu.module] || MODS['2-3-1'];
  return `<div class="pitch ${sm?'sm':''}" role="img" aria-label="Formazione ${esc(lu.module)}"><i class="l-mid"></i><i class="l-circ"></i><i class="l-box t"></i><i class="l-box b"></i>${pos.map(([x,y,r],i)=>{ const id=(lu.slots||[])[i]; const num=id&&S.players[id]?.number;
    return `<div class="pl" style="left:${x}%;top:${y}%"><span class="dot ${r==='POR'?'gk':''}">${id?esc(num||'•'):''}</span><span class="nm">${id?esc(short(nameOf(id))):r}</span></div>`; }).join('')}</div>`;
}

/* ---------- notifiche ---------- */
const PREFS = [['posts','Comunicazioni e sondaggi'],['events','Nuovi eventi (partite, allenamenti)'],['r24','Promemoria partita 24 ore prima'],['r12','Promemoria partita 12 ore prima'],['r2','Promemoria partita 2 ore prima'],['remind','Promemoria allenamenti e presenze'],['uisp','Risultati e classifica UISP']];
// prima c'era un'unica scelta "remind" anche per le partite: chi l'aveva tolta resta senza promemoria partite finché non li riattiva
const PREF_FALLBACK = { r24:'remind', r12:'remind', r2:'remind' };
const prefOn = (p, k) => (p||{})[k] !== undefined ? p[k] !== false : PREF_FALLBACK[k] ? (p||{})[PREF_FALLBACK[k]] !== false : true;
const allPrefs = p => Object.fromEntries(PREFS.map(([k])=>[k, prefOn(p, k)]));
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const pushOn = () => pushSupported() && Notification.permission === 'granted' && S.myTok && Object.keys(S.myTok.tokens||{}).length > 0;
async function pushToken(){
  const m = await import(MSG_URL);
  if (!(await m.isSupported())) throw new Error('unsupported');
  const reg = await navigator.serviceWorker.ready;
  return m.getToken(m.getMessaging(app), { vapidKey: CFG.vapidKey, serviceWorkerRegistration: reg });
}
async function savePush(tok){
  const prefs = allPrefs((S.myTok||{}).prefs);
  await setDoc(D('tokens/'+S.uid), { tokens:{ [tok]: Date.now() }, prefs }, { merge:true });
}
async function enablePush(){
  if (DEMO) return toast('Nell\'anteprima le notifiche non sono attive.');
  if (!pushSupported()) return toast(isIOS() ? 'Su iPhone prima aggiungi l\'app alla schermata Home e aprila da lì.' : 'Questo browser non supporta le notifiche.');
  if (!CFG.vapidKey || String(CFG.vapidKey).startsWith('INCOLLA')) return toast('Notifiche non ancora configurate dall\'amministratore.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return toast('Notifiche bloccate: puoi riattivarle dalle impostazioni del telefono.');
  try { await savePush(await pushToken()); toast('Notifiche attivate!'); } catch(e){ console.error(e); toast('Non sono riuscito ad attivare le notifiche, riprova.'); }
}
async function refreshPush(){
  if (DEMO || !pushSupported() || Notification.permission !== 'granted' || !CFG.vapidKey || String(CFG.vapidKey).startsWith('INCOLLA')) return;
  try { const tok = await pushToken(); if (!(S.myTok && (S.myTok.tokens||{})[tok])) await savePush(tok); } catch(_) {}
}
// Chi pubblica mette la notifica in coda e chiama subito il robot su Cloudflare (CFG.notifyUrl), che la invia in 1-2 secondi.
// Se il robot Cloudflare non risponde: l'amministratore sveglia quello su GitHub, per gli altri vale il giro automatico.
async function notifyTeam(kind, title, body, url, extra){
  if (!S.coach) return;
  if (await write(()=>addDoc(C('outbox'), { kind, title, body:String(body||'').slice(0,180), url:url||'#home', createdAt:Date.now(), sent:false, ...(extra||{}) })))
    if (!(await pingRobot())) wakeRobot();
}
async function pingRobot(){
  let why = '';
  if (!CFG.notifyUrl) why = 'indirizzo mancante (app non aggiornata)';
  else if (!auth.currentUser) why = 'accesso non pronto';
  else try {
    const r = await fetch(CFG.notifyUrl, { method:'POST', headers:{ 'Authorization':'Bearer '+await auth.currentUser.getIdToken() } });
    if (r.ok) return true;
    why = 'risposta ' + r.status + ' ' + (await r.text().catch(()=>'')).slice(0,80);
  } catch(e) { why = 'rete: ' + (e && e.message || e); }
  console.warn('Robot Cloudflare non raggiunto:', why);
  if (S.admin) toast('Robot veloce non raggiunto: ' + why);
  return false;
}
async function wakeRobot(){
  if (!S.admin) return;   // il gettone lo legge solo l'amministratore: per gli altri parte il giro automatico del robot
  try {
    if (!S.robot) { const d = await getDoc(D('private/robot')); S.robot = d.exists() ? d.data() : {}; }
    const tok = S.robot.token; if (!tok) return;
    const owner = S.robot.owner || (location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : '');
    const repo = S.robot.repo || location.pathname.split('/')[1] || 'rimineser';
    if (!owner) return;
    const r = await fetch(`https://api.github.com/repos/${owner}/${repo}/actions/workflows/notifiche.yml/dispatches`, { method:'POST', headers:{ 'Authorization':'Bearer '+tok, 'Accept':'application/vnd.github+json' }, body: JSON.stringify({ ref:'main' }) });
    if (!r.ok) toast('Notifica in coda: partirà a breve.');
  } catch(_) { toast('Notifica in coda: partirà a breve.'); }
}
function vPushCard(full){
  if (pushOn()) return full ? `<section class="card"><span class="lab">NOTIFICHE ATTIVE</span>${PREFS.map(([k,l])=>`<label class="ck"><input type="checkbox" data-ch="pref" value="${k}" ${prefOn((S.myTok||{}).prefs, k)?'checked':''}>${l}</label>`).join('')}</section>` : '';
  if (isIOS() && !standalone()) return full ? `<section class="card install"><b>Notifiche su iPhone</b><span class="mute">Prima aggiungi l'app alla schermata Home (Condividi → Aggiungi alla schermata Home), poi aprila dall'icona e attiva le notifiche qui.</span></section>` : '';
  if (pushSupported() && Notification.permission === 'denied') return full ? `<section class="card install"><b>Notifiche bloccate</b><span class="mute">Le hai bloccate: riattivale dalle impostazioni del telefono per questo sito, poi ricarica l'app.</span></section>` : '';
  if (!pushSupported() && !DEMO) return '';
  return `<section class="card install"><b>🔔 Attiva le notifiche</b><span class="mute">Ricevi subito comunicazioni, formazioni, promemoria e risultati UISP.</span><button class="pri" data-act="pushOn">Attiva notifiche</button></section>`;
}

/* ---------- campionato ---------- */
const LG = () => S.leagueDef;
const norm = t => String(t||'').toLowerCase().replace(/[^a-z0-9]/g,'');
const isUs = t => { const L=LG(); return L && norm(t)===norm(L.team); };
const dr = r => (r.gf-r.gs>0?'+':'')+(r.gf-r.gs);
function ourPos(){ const L=LG(); if (!L) return null; const i=L.standings.findIndex(r=>isUs(r.team)); return i<0?null:{pos:i+1,...L.standings[i]}; }
function lastPlayed(){ const L=LG(); return L ? [...L.rounds].reverse().find(r=>r.matches.some(m=>m.hg!=null)) : null; }
function nextRound(){ const L=LG(); return L ? L.rounds.find(r=>r.matches.some(m=>m.hg==null)) : null; }
const lDate = m => m.date ? new Date(m.date+'T12:00').toLocaleDateString('it-IT',{weekday:'short',day:'numeric',month:'short'}) : '';
function mRow(m){
  const us = isUs(m.home)||isUs(m.away), played = m.hg!=null;
  return `<div class="mrow ${us?'us':''}"><div class="mt">${played?'':`<span class="mute" style="font-size:12px">${esc(lDate(m))} · ${esc(m.time||'')} · ${esc(m.field||'')}</span>`}
    <span class="${played&&m.hg>m.ag?'w':''}">${esc(m.home)}</span><span class="${played&&m.ag>m.hg?'w':''}">${esc(m.away)}</span></div>
    <div class="ms">${played?`<b>${m.hg}</b><b>${m.ag}</b>`:'<span class="mute">vs</span>'}</div></div>`;
}
function hbars(rows, opts){
  const max = Math.max(1, ...rows.map(r=>r.v));
  return `<div class="hb" role="list">${rows.map(r=>`<div class="hbr ${r.sel?'sel':''}" role="listitem" title="${esc(r.name)}: ${r.v} ${opts.unit}"><span class="hbn">${esc(r.name)}</span><span class="hbt"><i style="width:${Math.max(r.v?3:0, r.v/max*100)}%;background:${r.sel?opts.on:opts.off}"></i></span><b class="hbv">${r.v}</b></div>`).join('')}</div>`;
}
// statistiche di campionato (UISP) di una squadra: riga di classifica
function teamRow(name){ const L = LG(); if (!L || !name) return null; const i = L.standings.findIndex(r=>norm(r.team)===norm(name)); return i < 0 ? null : {pos:i+1, ...L.standings[i]}; }
function vsStatsSheet(eid){
  const e = S.events.find(v=>v.id===eid), L = LG(); if (!e || !L) return;
  const usN = TEAM(), opN = e.opponent || 'Avversario', U = teamRow(L.team), O = teamRow(opN); if (!U || !O) return toast('Statistiche non disponibili per questa squadra');
  const avg = (x, g) => g ? Math.round(x/g*10)/10 : 0;   // media a partita, 1 decimale
  const rows = [['Punti', U.pt, O.pt], ['Vittorie', U.v, O.v], ['Pareggi', U.n, O.n], ['Sconfitte', U.p, O.p], ['Gol fatti\na partita', avg(U.gf, U.g), avg(O.gf, O.g)], ['Gol subiti\na partita', avg(U.gs, U.g), avg(O.gs, O.g)]];
  // istogramma a barre VERTICALI (scelta dell'amministratore, al posto del radar), helper colBars
  openSheet(`${head('Statistiche')}<div class="sc-legend"><span><i class="us"></i>${esc(usN)}</span><span><i class="them"></i>${esc(opN)}</span></div>
    ${colBars(rows.map(([l,u,t])=>[l, [u, t]]), [usN, opN], 150)}`);
}
/* istogramma a barre verticali: rows = [[nome (\n = a capo), [valore noi, valore avversario?]]]; una colonna per voce,
   barre affiancate (rossa noi, blu avversario), alte in proporzione al più alto della colonna (ogni voce ha la sua scala),
   valore sopra e nome sotto; basi allineate. names = nomi delle serie (per chi usa il lettore di schermo). */
function colBars(rows, names, hmax, common){   // common: una sola scala per tutto il grafico (serve con una serie sola)
  const nf = v => Number.isInteger(v) ? String(v) : v.toLocaleString('it-IT', {maximumFractionDigits:1}), cls = ['us','them'];
  const bar = (v, m, k) => `<div class="vs-c"><b>${nf(v)}</b><i class="${cls[k]}" style="height:${v && m ? Math.max(3, v/m*hmax).toFixed(1) : 0}px"></i><span class="sr">${esc(names[k]||'')}</span></div>`;
  return `<div class="vs-bars" role="list" style="grid-template-columns:repeat(${rows.length},1fr)">${rows.map(([l,vs])=>{ const m = common ? Math.max(...rows.flatMap(r=>r[1])) : Math.max(...vs);
    return `<div class="vs-g" role="listitem" aria-label="${esc(l.replace('\n',' '))}: ${vs.map((v,k)=>`${esc(names[k]||'')} ${nf(v)}`).join(', ')}"><div class="vs-p" style="height:${hmax+20}px">${vs.map((v,k)=>bar(v,m,k)).join('')}</div><span class="vs-l">${esc(l).replace('\n','<br>')}</span></div>`; }).join('')}</div>`;
}
function vStats(L){
  const teams = L.standings.map(r=>r.team);
  if (!S.steam || !teams.includes(S.steam)) S.steam = (L.standings.find(r=>isUs(r.team))||L.standings[0]||{}).team;
  const T = S.steam, row = L.standings.find(r=>r.team===T) || {}, same = t => norm(t)===norm(T);
  const cardsOf = t => { const k = Object.keys(L.cards||{}).find(x=>norm(x)===norm(t)); return (L.cards||{})[k] || {amm:0,esp:0,diff:0}; };
  const C = cardsOf(T), g = row.g || 0;
  const games = []; L.rounds.forEach(r=>r.matches.forEach(m=>{ if (m.hg==null) return; if (same(m.home)) games.push({n:r.n, f:m.hg, s:m.ag, opp:m.away}); else if (same(m.away)) games.push({n:r.n, f:m.ag, s:m.hg, opp:m.home}); }));
  const clean = games.filter(x=>x.s===0).length;
  const tile = (v,l) => `<div class="tile"><b>${v}</b><span>${l}</span></div>`;
  let h = `<label>Squadra<select data-ch="steam">${teams.map(t=>`<option ${t===T?'selected':''}>${esc(t)}</option>`).join('')}</select></label>
  <section class="card"><span class="lab">${esc(T).toUpperCase()}</span><div class="tiles">
    ${tile(row.pt??'–','Punti')}${tile(row.gf??'–','Gol fatti')}${tile(row.gs??'–','Gol subiti')}${tile(row.gf!=null?dr(row):'–','Differenza reti (fatti − subiti)')}
    ${tile(g?(row.gf/g).toFixed(1):'–','Gol fatti a partita')}${tile(g?(row.gs/g).toFixed(1):'–','Gol subiti a partita')}${tile(clean,'Porta inviolata')}${tile(row.cd??'–','Punti disciplina')}
    ${tile(C.amm,'Ammonizioni')}${tile(C.diff,'Diffide')}${tile(C.esp,'Squalifiche / espulsioni')}${tile(g,'Partite giocate')}</div></section>`;
  const maxG = Math.max(1, ...games.map(x=>Math.max(x.f,x.s)));
  h += `<section class="card"><span class="lab">GOL PER GIORNATA · ${esc(T).toUpperCase()}</span><div class="legend"><span><i style="background:#2B6CB0"></i>Gol fatti da ${esc(T)}</span><span><i style="background:#E30613"></i>Gol subiti da ${esc(T)}</span></div>
    ${games.length?`<div class="vb">${games.map(x=>`<div class="vbc" title="${x.n}ª giornata vs ${esc(x.opp)}: ${x.f}-${x.s}"><div class="vbb"><span><em>${x.f}</em><i style="height:${x.f/maxG*100}%;background:#2B6CB0"></i></span><span><em>${x.s}</em><i style="height:${x.s/maxG*100}%;background:#E30613"></i></span></div><small>${x.n}ª</small><small class="vbo">vs ${esc(x.opp)}</small></div>`).join('')}</div>`:'<p class="mute">Nessuna partita giocata.</p>'}</section>`;
  h += `<section class="card"><span class="lab">GOL FATTI · TUTTE LE SQUADRE</span>${hbars([...L.standings].sort((a,b)=>b.gf-a.gf).map(r=>({name:r.team,v:r.gf,sel:same(r.team)})),{on:'#2B6CB0',off:'#C5D6EA',unit:'gol fatti'})}</section>`;
  h += `<section class="card"><span class="lab">GOL SUBITI · MIGLIORI DIFESE IN ALTO</span>${hbars([...L.standings].sort((a,b)=>a.gs-b.gs).map(r=>({name:r.team,v:r.gs,sel:same(r.team)})),{on:'#E30613',off:'#F4C2C6',unit:'gol subiti'})}</section>`;
  h += `<section class="card"><span class="lab">AMMONIZIONI · TUTTE LE SQUADRE</span>${hbars(L.standings.map(r=>({name:r.team,v:cardsOf(r.team).amm,sel:same(r.team)})).sort((a,b)=>b.v-a.v),{on:'#111111',off:'#CFCFCF',unit:'ammonizioni'})}<p class="mute" style="margin:0;font-size:13px">Contate dai provvedimenti dei comunicati UISP.</p></section>`;
  if (L.standings.some(r=>r.cd!=null)) h += `<section class="card"><span class="lab">PUNTI DISCIPLINA · I PIÙ CORRETTI IN ALTO</span>${hbars([...L.standings].filter(r=>r.cd!=null).sort((a,b)=>a.cd-b.cd).map(r=>({name:r.team,v:r.cd,sel:same(r.team)})),{on:'#111111',off:'#CFCFCF',unit:'punti disciplina'})}</section>`;
  return h;
}
function vCampionato(){
  const L = LG(); if (!L) return `<h2>Campionato</h2><div class="empty">Dati del campionato non disponibili.</div>`;
  const me = ourPos(), nr = nextRound();
  const ourNext = nr && nr.matches.find(m=>isUs(m.home)||isUs(m.away));
  let h = `<h2>Campionato</h2><p class="mute" style="margin:-6px 0 0">${esc(L.org)} · ${esc(L.name)} ${esc(L.season)}</p>`;
  if (me) h += `<section class="card dark"><div class="score"><div><b>${me.pos}°</b>Posizione</div><div><b>${me.pt}</b>Punti</div><div><b>${me.v}-${me.n}-${me.p}</b>V-N-P</div></div>
    ${ourNext?`<p class="txt" style="margin:0;color:#C9CDD6">Prossima: <b style="color:#fff">${esc(isUs(ourNext.home)?ourNext.away:ourNext.home)}</b> · ${esc(lDate(ourNext))} ore ${esc(ourNext.time||'')} · campo ${esc(ourNext.field||'')}</p>`:''}</section>`;
  h += `<div class="mods" role="tablist" aria-label="Sezioni campionato">${[['classifica','Classifica'],['statistiche','Statistiche'],['risultati','Risultati'],['calendario','Calendario'],['marcatori','Marcatori'],['disciplina','Cartellini']].map(([k,l])=>`<button role="tab" class="${S.ltab===k?'on':''}" aria-selected="${S.ltab===k}" data-act="ltab" data-k="${k}">${l}</button>`).join('')}</div>`;
  if (S.ltab==='classifica') h += `<section class="card" style="padding:8px 6px"><div class="scroll"><table class="tbl"><thead><tr><th>#</th><th style="text-align:left">Squadra</th><th>Pt</th><th>G</th><th>V</th><th>N</th><th>P</th><th>DR</th></tr></thead><tbody>${L.standings.map((r,i)=>`<tr class="${isUs(r.team)?'us':''}"><td>${i+1}</td><td class="tn">${esc(r.team)}</td><td><b>${r.pt}</b></td><td>${r.g}</td><td>${r.v}</td><td>${r.n}</td><td>${r.p}</td><td>${dr(r)}</td></tr>`).join('')}</tbody></table></div></section>`;
  if (S.ltab==='risultati'){ const played = L.rounds.filter(r=>r.matches.some(m=>m.hg!=null)); if (!S.lround || !played.find(r=>r.n===S.lround)) S.lround = (lastPlayed()||{}).n;
    const r = played.find(x=>x.n===S.lround);
    h += `<div class="mods">${played.map(x=>`<button class="${x.n===S.lround?'on':''}" data-act="lround" data-n="${x.n}" aria-label="Giornata ${x.n}">${x.n}ª</button>`).join('')}</div>`;
    h += r ? `<section class="card"><span class="lab">${r.n}ª GIORNATA</span>${r.matches.map(mRow).join('')}${r.rest?`<p class="mute" style="margin:0">Riposa: ${esc(r.rest)}</p>`:''}</section>` : '<div class="empty">Nessun risultato ancora.</div>'; }
  if (S.ltab==='calendario') { const fut = L.rounds.filter(r=>r.matches.some(m=>m.hg==null));
    h += fut.length ? fut.map(r=>`<section class="card"><span class="lab">${r.n}ª GIORNATA</span>${[...r.matches].filter(m=>m.hg==null).sort((a,b)=>((a.date||'')+(a.time||'')).localeCompare((b.date||'')+(b.time||''))).map(mRow).join('')}${r.rest?`<p class="mute" style="margin:0">Riposa: ${esc(r.rest)}</p>`:''}</section>`).join('') + '<p class="mute" style="font-size:13px">UISP pubblica il programma una giornata alla volta: le prossime compariranno da sole.</p>' : '<div class="empty">Il programma delle prossime giornate non è ancora uscito.</div>'; }
  if (S.ltab==='statistiche') h += vStats(L);
  if (S.ltab==='marcatori') { const sc = L.scorers||[], ours = sc.filter(x=>!x.team||isUs(x.team));
    h += `<section class="card"><span class="lab">I NOSTRI MARCATORI</span>${ours.length?ours.map(x=>`<div class="row sp" style="padding:4px 0"><span>${esc(x.name)}</span><b class="res">${x.goals}</b></div>`).join(''):'<p class="mute">Ancora nessun gol in classifica.</p>'}</section>`;
    if (sc.some(x=>x.team)) h += `<section class="card"><span class="lab">CLASSIFICA MARCATORI</span>${sc.slice(0,15).map(x=>`<div class="mrow ${isUs(x.team)?'us':''}" ${isUs(x.team)?'':'style="padding:8px 0"'}><div class="mt"><b>${esc(x.name)}</b><span class="mute" style="font-size:13px">${esc(x.team)}</span></div><b class="res">${x.goals}</b></div>`).join('')}</section>`; }
  if (S.ltab==='disciplina') { const d = L.discipline||{}, lab = {squalifiche:'Squalifiche',diffide:'Diffide',ammonizioni:'Ammonizioni'};
    const ours = k => (d[k]||[]).filter(x=>isUs(x.team));
    h += `<section class="card"><span class="lab">THE RIMINESER · ULTIMO COMUNICATO</span>${['squalifiche','diffide','ammonizioni'].map(k=>`<div><b>${lab[k]}</b><div class="names">${ours(k).map(x=>`<span class="chip ${k==='ammonizioni'?'forse':'partita'}">${esc(x.name)}${x.note?' · '+esc(x.note):''}</span>`).join('')||'<span class="mute">Nessuno</span>'}</div></div>`).join('')}</section>
    <details class="card"><summary>Tutte le squadre</summary>${['squalifiche','diffide','ammonizioni'].map(k=>`<div><b>${lab[k]}</b>${(d[k]||[]).map(x=>`<div class="mute" style="font-size:14px">${esc(x.name)} – ${esc(x.team)}${x.note?' · '+esc(x.note):''}</div>`).join('')||'<div class="mute">Nessuno</div>'}</div>`).join('')}</details>`; }
  h += `<p class="mute" style="font-size:13px">Si aggiorna da solo appena UISP Rimini pubblica un nuovo comunicato. Ultimo comunicato letto: ${esc(new Date(L.updated+'T12:00').toLocaleDateString('it-IT',{day:'numeric',month:'long'}))}. <a href="${esc(L.source)}" target="_blank" rel="noopener">Comunicati ufficiali</a></p>`;
  return h;
}

/* ---------- schermate ---------- */
function vInstall(){
  if (standalone()) return '';
  if (installEvt) return `<section class="card install"><b>Installa l'app sul telefono</b><span class="mute">Avrai l'icona della squadra sulla schermata Home.</span><button class="pri" data-act="install">Installa</button></section>`;
  if (isIOS()) return `<section class="card install"><b>Installa l'app sull'iPhone</b><span class="mute">In Safari tocca Condividi (il quadrato con la freccia), poi "Aggiungi alla schermata Home".</span></section>`;
  return '';
}
function vHome(){
  const nx = upcoming()[0]; let h = vInstall() + vPushCard(false);
  if (asAdmin() && pendingP().length) h += `<section class="card install"><b>${pendingP().length} giocator${pendingP().length>1?'i aspettano':'e aspetta'} la tua approvazione</b><button class="sec" data-act="go" data-t="rosa">Vai alla Rosa</button></section>`;
  // Un solo riquadro: il prossimo evento, partita o allenamento.
  if (nx) { const isM = nx.type==='partita', pres = roster().filter(id=>ans(id,nx.id)==='si').length;
    h += `<section class="card"><div class="row sp"><span class="lab">PROSSIMO APPUNTAMENTO</span><span class="row" style="gap:6px"><span class="chip ${isM?'partita':''}">${isM?'Partita':'Allenamento'}</span></span></div>
    <h2>${isM?'The Rimineser F.P. <span style="color:var(--red)">vs</span> '+esc(nx.opponent||'Avversario'):'Allenamento'}</h2>
    <div class="row" style="gap:14px"><span class="res" style="white-space:nowrap">${esc(nx.time||'--:--')}</span><span class="mute" style="text-transform:capitalize">${esc(fmtD(nx,{weekday:'long',day:'numeric',month:'long'}))}</span></div>
    ${meetOf(nx)?`<div class="row" style="gap:6px;font-weight:600"><span class="chip">🕘 Ritrovo ${esc(meetOf(nx))}</span>${isM?'<span class="mute" style="font-size:13px">45 minuti prima</span>':''}</div>`:''}
    <div class="row mute" style="gap:6px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s7-6.5 7-12a7 7 0 0 0-14 0c0 5.5 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/></svg>${esc(nx.location||'Campo da definire')}</div>
    ${rsvpBtns(nx.id)}${bar(nx.id, true)}
    <div class="btns"><button class="sec" style="flex:1" data-act="who" data-e="${esc(nx.id)}">Presenti (${pres})</button></div>
    ${isM && teamRow(nx.opponent) ? `<button class="sec" data-act="vsStats" data-e="${esc(nx.id)}">Statistiche delle due squadre</button>` : ''}
    <button class="lnk" style="align-self:flex-end;min-height:32px" data-act="go" data-t="presenze">Tutte le presenze ›</button></section>`; }
  const lp = ourPos(); if (lp) h += `<button class="card" style="flex-direction:row;align-items:center;border:0;text-align:left;width:100%" data-act="go" data-t="campionato"><span class="num" style="width:46px;height:46px;font-size:24px">${lp.pos}°</span><span style="flex:1;min-width:0"><b>Campionato UISP · ${lp.pt} punti</b><br><span class="mute" style="white-space:nowrap;font-size:13.5px">${lp.v} vinte · ${lp.n} pareggiate · ${lp.p} perse</span></span>›</button>`;
  if (!nx) h += `<section class="card dark"><span class="lab" style="color:#FF4D5E">CALENDARIO</span><p class="txt">Nessun evento in programma.${S.coach?' Aggiungilo dal Calendario.':''}</p></section>`;
  h += `<div class="row sp"><h2>Comunicazioni</h2></div>`;
  h += S.posts.length ? S.posts.map(vPost).join('') : `<div class="empty">Ancora nessuna comunicazione.</div>`;
  if (S.config.instagram) { const u=String(S.config.instagram).replace(/^@/,''); h += `<a class="card" style="flex-direction:row;align-items:center;text-decoration:none;color:inherit" href="https://www.instagram.com/${encodeURIComponent(u)}/" target="_blank" rel="noopener"><svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--red)" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="var(--red)"/></svg><span style="flex:1"><b>Seguici su Instagram</b><br><span class="mute">@${esc(u)}</span></span>›</a>`; }
  if (canPost()) h += `<button class="fab" data-act="newPost" aria-label="Nuova comunicazione o sondaggio">${icoPlus}</button>`;
  return h;
}
function vPost(p){
  const d = p.createdAt ? new Date(p.createdAt).toLocaleString('it-IT',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}) : '';
  let poll = '';
  if (Array.isArray(p.options) && p.options.length){
    const v = Object.entries(S.votes).map(([id,x])=>[id,x?.answers?.[p.id]]).filter(x=>x[1]!=null);
    const tot = v.length, my = S.votes[S.uid]?.answers?.[p.id];
    poll = p.options.map((o,i)=>{ const n=v.filter(x=>x[1]===i).length; return `<button class="opt ${my===i?'me':''}" aria-pressed="${my===i}" data-act="vote" data-p="${esc(p.id)}" data-i="${i}"><i style="width:${tot?n/tot*100:0}%"></i><span><span>${esc(o)}</span><span>${n}</span></span></button>`; }).join('')
      + `<details><summary>Chi ha votato (${tot})</summary>${p.options.map((o,i)=>`<div class="mute">${esc(o)}</div><div class="names">${v.filter(x=>x[1]===i).map(x=>`<span class="chip">${esc(nameOf(x[0]))}</span>`).join('')||'<span class="mute">—</span>'}</div>`).join('')}</details>`;
  }
  return `<article class="card"><div class="row"><img class="crestimg" src="icons/logo-256.png" alt="" width="36" height="36" style="width:36px;height:36px"><div style="flex:1"><b>${esc(!p.author ? 'The Rimineser F.P.' : (S.config.coaches||[]).includes(p.author) ? 'Amministratore' : nameOf(p.author))}</b>${p.author && !(S.config.coaches||[]).includes(p.author) ? tagLabel(p.author) : ''}<div class="mute" style="font-size:13px">${esc(d)}</div></div>${p.important?'<span class="chip partita">Importante</span>':''}${canPost()?`<button class="lnk" data-act="delPost" data-id="${esc(p.id)}">Elimina</button>`:''}</div>
  <p class="txt">${esc(p.text)}</p>${poll}</article>`;
}
function vPresenze(){
  const ev = upcoming().slice(0,8);
  if (!ev.length) return `<h2>Presenze</h2><div class="empty">Nessun evento in arrivo.</div>`;
  return `<h2>Presenze</h2>` + ev.map(e=>{
    return `<section class="card" id="ev-${esc(e.id)}"><div class="row sp"><span class="chip ${e.type==='partita'?'partita':''}">${e.type==='partita'?'Partita':'Allenamento'}</span><span class="mute">${esc(fmtD(e))} · ${esc(timesTxt(e))}</span></div>
    <h3>${esc(evName(e))}</h3>${rsvpBtns(e.id)}${bar(e.id)}
    <details><summary>Presenti</summary>
      ${attendees(e,true)}
      ${S.coach?`<p class="mute" style="margin:0">Tocca un nome per cambiare la sua risposta.</p>${S.admin?`<button class="pri" data-act="pushRemind" data-e="${esc(e.id)}">🔔 Notifica a chi non ha risposto</button>`:''}<button class="sec" data-act="remind" data-e="${esc(e.id)}">Copia promemoria per WhatsApp</button>`:''}
    </details></section>`;
  }).join('');
}
function luCard(l, sm){
  return `<div><b>Panchina</b><div class="names">${(l.bench||[]).map(id=>`<span class="chip">${esc(nameOf(id))}</span>`).join('')||'<span class="mute">—</span>'}</div></div>${l.tactic?`<div><b>Tattica</b><p class="txt">${esc(l.tactic)}</p></div>`:''}`;
}
const scHolderOf = eid => !!(S.scout && S.scout.eid===eid && scMine(S.scout));
const canEditLu = e => !!e && !luLocked(e) && (canLineup() || scHolderOf(e.id));
function vFormazione(){
  const ms = [...upcoming().filter(e=>e.type==='partita'), ...past().filter(e=>e.type==='partita')];
  if (!ms.length) return `<h2>Formazione</h2><div class="empty">Nessuna partita in calendario.</div>`;
  if (!ms.find(e=>e.id===S.fe)) S.fe = ms[0].id;
  const e = ms.find(x=>x.id===S.fe);
  if (canScout()) scWatch(e.id);   // per sapere se chi guarda sta facendo lo scouting di questa partita
  let h = `<button class="lnk" style="align-self:flex-start" data-act="go" data-t="scouting">‹ Torna allo Scouting</button><h2>Formazione</h2><label>Partita<select data-ch="fe">${ms.map(x=>`<option value="${esc(x.id)}" ${x.id===S.fe?'selected':''}>${esc(fmtD(x))} – ${esc(evName(x))}</option>`).join('')}</select></label>`;
  if (luLocked(e)){
    const lus = getLus(e).filter(l=>l.published || canLineup());
    h += `<section class="card install"><b>🔒 Formazioni bloccate</b><span class="mute">Sono passate 5 ore dall'inizio della partita: le formazioni sono salvate così per sempre e nessuno può più modificarle.</span></section>`;
    if (!lus.length) return h + `<div class="card"><p class="txt mute">Per questa partita non era stata inserita nessuna formazione.</p></div>`;
    return h + lus.map(l=>`<section class="card"><div class="row sp"><h3>${esc(l.name||'Formazione')}</h3><span class="row" style="gap:6px">${l.published?'':'<span class="chip">Bozza</span>'}<span class="chip">${esc(l.module)}</span></span></div>${pitch(l)}${luCard(l)}</section>`).join('');
  }
  if (!canEditLu(e)){
    const pub = getLus(e).filter(l=>l.published);
    if (!pub.length) return h + `<div class="card"><p class="txt mute">Nessuna formazione ancora pubblicata per questa partita.</p></div>`;
    if (pub.length>1) h += `<p class="mute" style="margin:0">Ci sono ${pub.length} formazioni possibili.</p>`;
    return h + pub.map(l=>`<section class="card"><div class="row sp"><h3>${esc(l.name||'Formazione')}</h3><span class="chip">${esc(l.module)}</span></div>${pitch(l)}${luCard(l)}</section>`).join('');
  }
  const srcLu = JSON.stringify(getLus(e));
  if (S.draft && S.draft.eid === e.id && !S.draft.dirty && S.draft.src !== srcLu) S.draft = null;
  if (!S.draft || S.draft.eid !== e.id){ const items = getLus(e).map(l=>({name:l.name||'Formazione', module:l.module||'2-3-1', slots:[...(l.slots||[])].concat(Array(7).fill('')).slice(0,7), bench:[...(l.bench||[])], tactic:l.tactic||'', published:!!l.published}));
    S.draft = {eid:e.id, idx:0, src:srcLu, items: items.length ? items : [blankLu(1)]}; }
  const Dr = S.draft; if (Dr.idx >= Dr.items.length) Dr.idx = 0;
  const L = Dr.items[Dr.idx], r = squad(), pos = MODS[L.module];
  const mark = id => (({si:' ✓',forse:' ?',no:' ✗'})[ans(id,e.id)] || '') + (roleAt(id,e.id)==='dirigente' ? ' (dirigenza)' : '');
  if (scHolderOf(e.id) && !canLineup()) h += `<section class="card install"><b>✍️ Stai facendo lo scouting di questa partita</b><span class="mute">Puoi modificare la formazione: i cambi si vedono subito anche nello Scouting.</span></section>`;
  h += `<div class="mods" role="tablist" aria-label="Formazioni">${Dr.items.map((l,i)=>`<button role="tab" class="${i===Dr.idx?'on':''}" aria-selected="${i===Dr.idx}" data-act="luSel" data-i="${i}">${esc(l.name||'Formazione '+(i+1))}${l.published?' ✓':''}</button>`).join('')}<button data-act="luAdd" aria-label="Aggiungi una formazione">+ Nuova</button></div>
  <section class="card"><div class="row sp"><span class="chip ${L.published?'si':''}">${L.published?'Pubblicata':'Bozza: i giocatori non la vedono'}</span><button class="lnk" data-act="copyLu">Copia dall'ultima partita</button></div>
    <label>Nome formazione<input data-in="luname" value="${esc(L.name)}" maxlength="30"></label>
    <div class="mods" role="group" aria-label="Modulo">${Object.keys(MODS).map(m=>`<button class="${m===L.module?'on':''}" aria-pressed="${m===L.module}" data-act="mod" data-m="${m}">${m}</button>`).join('')}</div>
    ${pitch(L)}
    <div class="slots">${pos.map(([,,role],i)=>`<label>${i+1}. ${role}<select data-ch="slot" data-i="${i}"><option value="">—</option>${r.map(id=>`<option value="${esc(id)}" ${L.slots[i]===id?'selected':''}>${esc(nameOf(id))}${mark(id)}</option>`).join('')}</select></label>`).join('')}</div>
    <p class="mute" style="margin:0">✓ presente · ? forse · ✗ assente</p>
    <div><b>Panchina</b><div class="names" style="flex-direction:column">${r.filter(id=>!L.slots.includes(id)).map(id=>`<label class="ck"><input type="checkbox" data-ch="bench" value="${esc(id)}" ${L.bench.includes(id)?'checked':''}>${esc(nameOf(id))}${mark(id)}</label>`).join('')||'<span class="mute">Nessun altro giocatore in rosa.</span>'}</div></div>
    <label>Tattica e indicazioni<textarea data-in="tac" placeholder="Es. pressing alto, uscita dal basso col portiere, marcature sui calci d'angolo…">${esc(L.tactic)}</textarea></label>
    <div class="btns"><button class="sec" style="flex:1" data-act="saveLu" data-p="0">${L.published?'Nascondi':'Salva bozza'}</button><button class="pri" style="flex:1" data-act="saveLu" data-p="1">${L.published?'Aggiorna':'Pubblica'}</button></div>
    <button class="lnk" style="align-self:flex-start" data-act="luDel">Elimina questa formazione</button></section>`;
  return h;
}
function evRow(e){
  const my = ans(actId(),e.id), res = e.result && e.result.us!=null && e.result.them!=null;
  return `<div class="ev"><div class="ed"><b>${esc(fmtD(e,{day:'numeric'})||'–')}</b><small>${esc(fmtD(e,{weekday:'short'}))}</small></div>
  <div class="eb"><div class="row" style="gap:6px"><span class="chip ${e.type==='partita'?'partita':''}">${e.type==='partita'?'Partita':'Allenamento'}</span>${e.uisp?`<span class="chip">UISP ${e.uisp}ª</span>`:''}${my?`<span class="chip ${my}">${LAB[my]}</span>`:''}</div>
  <h3>${esc(evName(e))}${res?` <span class="res">${esc(e.result.us)}–${esc(e.result.them)}</span>`:''}</h3>
  <span class="mute">${esc(timesTxt(e))}${e.location?' · '+esc(e.location):''}</span>${e.notes?`<span class="mute">${esc(e.notes)}</span>`:''}</div>
  ${S.coach?`<button class="lnk" data-act="editEv" data-id="${esc(e.id)}">Modifica</button>`:''}</div>`;
}
function byMonth(list){
  const g = {}; list.forEach(e=>{ const k=fmtD(e,{month:'long',year:'numeric'}) || 'Data non comunicata'; (g[k]=g[k]||[]).push(e); });
  return Object.entries(g).map(([k,v])=>`<section class="card"><span class="lab" style="text-transform:capitalize">${esc(k)}</span>${v.map(evRow).join('')}</section>`).join('');
}
function vCalendario(){
  // solo ciò che deve ancora succedere: le partite giocate stanno nell'Archivio (scelta dell'amministratore)
  const up = upcoming();
  return `<div class="row sp"><h2>Calendario</h2>${S.coach?'<button class="pri" data-act="newEv">+ Evento</button>':''}</div>
  ${up.length?byMonth(up):'<div class="empty">Nessun evento in programma.</div>'}
  ${vLeagueCal()}`;
}
/* ---- campionato UISP: tutte le nostre giornate (dai comunicati + dal calendario completo caricato dall'app).
   La UISP pubblica sul sito solo una giornata in avanti; il calendario completo lo manda alle squadre in PDF:
   chiunque sia iscritto lo carica qui, l'app ne estrae il testo (pdf.js) e lo salva in uploads/calendar;
   il robot (uisp.yml → tools/uisp_calendar.py) lo legge e aggiunge le partite a campionato.json ("cal": true). */
function vLeagueCal(){
  const L = LG(); if (!L) return '';
  const d0 = new Date(), today = `${d0.getFullYear()}-${String(d0.getMonth()+1).padStart(2,'0')}-${String(d0.getDate()).padStart(2,'0')}`, rows = [];
  for (const r of L.rounds||[]) { const m = (r.matches||[]).find(x=>isUs(x.home)||isUs(x.away));
    if (m) rows.push({n:r.n, m}); else if (isUs(r.rest)) rows.push({n:r.n, rest:true}); }
  const next = rows.find(x=>x.m && x.m.hg==null && (!x.m.date || x.m.date >= today));
  if (!next && !S.coach) return '';   // solo la prossima giornata: le passate sono nell'Archivio (scelta dell'amministratore)
  const line = x => { if (x.rest) return `<div class="lc-row"><span class="lc-n">${x.n}ª</span><div class="lc-main"><b>Turno di riposo</b></div></div>`;
    const m = x.m, home = isUs(m.home), opp = home ? m.away : m.home, played = m.hg!=null;
    const us = played ? (home?m.hg:m.ag) : null, th = played ? (home?m.ag:m.hg) : null, out = played ? (us>th?'w':us===th?'d':'l') : '';
    const when = m.date ? `${new Date(m.date+'T12:00').toLocaleDateString('it-IT',{weekday:'short',day:'numeric',month:'short'}).replace(/^./, c=>c.toUpperCase())}${m.time?' · '+m.time:''}${m.field?' · '+m.field:''}` : 'Data da comunicare';
    return `<div class="lc-row ${x===next?'next':''} ${played?'done':''}"><span class="lc-n">${x.n}ª</span>
      <div class="lc-main"><b>${home?'vs':'@'} ${esc(opp)}</b><span class="mute">${esc(when)}${m.cal?' · <i>dal calendario</i>':''}</span></div>
      ${played?`<span class="lc-res ${out}">${us}–${th}</span>`:x===next?'<span class="chip partita">Prossima</span>':''}</div>`; };
  const up = S.calUp, st = up && up.status==='new' ? '⏳ Sto leggendo il calendario caricato (di solito 1-2 minuti)…'
    : up && up.status==='errore' ? '⚠️ ' + (up.msg || 'Non sono riuscito a leggere il calendario') + (up.name?` (${up.name})`:'')
    : L.calendar ? `Calendario completo caricato: ${L.calendar.ours} partite nostre${L.calendar.file?' · '+L.calendar.file:''}` : 'La UISP pubblica una giornata alla volta: carica il calendario completo che vi manda in PDF.';
  // solo il tasto per caricare il calendario e il suo stato: la prossima partita è già nell'elenco sopra (scelta dell'amministratore)
  if (!S.coach) return '';
  return `<section class="card">
    ${S.coach?`<label class="lc-up" role="button" tabindex="0"><span class="lc-ic" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M12 17v-6M9.5 13.5 12 11l2.5 2.5"/></svg></span>
      <span class="lc-tx"><b>Carica calendario UISP</b><small>Il PDF completo che la UISP manda alla squadra</small></span><span class="lc-go" aria-hidden="true">›</span>
      <input type="file" accept="application/pdf,.pdf" data-ch="calfile" hidden></label>`:''}
    <span class="mute lc-st">${st}</span></section>`;
}
let pdfjsP = null;
const loadPdfjs = () => pdfjsP || (pdfjsP = new Promise((ok, ko)=>{ const sc = document.createElement('script');
  sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  sc.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'; ok(window.pdfjsLib); };
  sc.onerror = () => { pdfjsP = null; ko(new Error('lettore PDF non scaricato')); }; document.head.appendChild(sc); }));
// testo del PDF riga per riga (le righe delle tabelle restano unite: squadre, data, ora, campo)
async function pdfText(file){
  const lib = await loadPdfjs(), pdf = await lib.getDocument({data: await file.arrayBuffer()}).promise, out = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const items = (await (await pdf.getPage(i)).getTextContent()).items.filter(t=>t.str && t.str.trim());
    const rows = [];
    for (const t of items) { const y = t.transform[5], x = t.transform[4]; let r = rows.find(r=>Math.abs(r.y-y) < 3); if (!r) rows.push(r = {y, parts:[]}); r.parts.push([x, t.str]); }
    rows.sort((a,b)=>b.y-a.y).forEach(r=>out.push(r.parts.sort((a,b)=>a[0]-b[0]).map(p=>p[1].trim()).join(' ')));
  }
  return out.join('\n');
}
async function uploadCalendar(file){
  if (!file) return; if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) return toast('Scegli il file PDF del calendario');
  toast('Leggo il PDF…');
  let text = '';
  try { text = (await pdfText(file)).slice(0, 390000); } catch (e) { console.error(e); return toast('Non riesco ad aprire il PDF: ' + (e.message||e)); }
  if (!/GIORNATA/i.test(text)) return toast('Nel PDF non trovo le giornate del campionato: è il calendario giusto?');
  if (await write(()=>setDoc(D('uploads/calendar'), {text, name:file.name.slice(0,190), by:S.uid, at:serverTimestamp(), status:'new'}))) {
    toast('Calendario caricato: lo sto leggendo, tra 1-2 minuti compare qui'); pingRobot(); }
}
function vArchivio(){
  const ms = past().filter(e=>e.type==='partita');
  const done = ms.filter(e=>e.result && e.result.us!=null && e.result.them!=null);
  const w = done.filter(e=>+e.result.us>+e.result.them).length, d = done.filter(e=>+e.result.us===+e.result.them).length, l = done.length-w-d;
  let h = `<h2>Archivio partite</h2><section class="card dark"><div class="score"><div><b>${w}</b>Vinte</div><div><b>${d}</b>Pareggi</div><div><b>${l}</b>Perse</div></div></section>`;
  if (!ms.length) return h + `<div class="empty">Le partite giocate, con formazione e tattica, compariranno qui.</div>`;
  return h + ms.map(e=>{ const lus=[], lu=null, res=e.result&&e.result.us!=null&&e.result.them!=null;
    const out = res ? (+e.result.us>+e.result.them?['V','si']:+e.result.us===+e.result.them?['N','forse']:['P','no']) : null;
    return `<details class="card"><summary style="color:inherit;justify-content:space-between;gap:10px"><span><span class="mute" style="font-size:13px">${esc([e.uisp ? e.uisp+'ª giornata' : '', fmtD(e)].filter(Boolean).join(' · '))}</span><br><b class="cond" style="font-size:21px">${esc(evName(e))}</b></span><span class="row" style="gap:6px">${lu?`<span class="chip">${esc(lu.module)}${lus.length>1?' +'+(lus.length-1):''}</span>`:''}${res?`<span class="res">${esc(e.result.us)}–${esc(e.result.them)}</span><span class="chip ${out[1]}">${out[0]}</span>`:'<span class="chip forse">Risultato in aggiornamento</span>'}</span></summary>
    ${S.scoutAll && stPlayed(S.scoutAll[e.id]) ? `<button class="sec" data-act="stGo" data-e="${esc(e.id)}">📊 Statistiche dello scouting</button>` : ''}
    ${e.notes?`<p class="txt mute">${esc(e.notes)}</p>`:''}</details>`; }).join('');
}
function vRosa(){
  const r = roster(), on = onlineCount();
  let h = `<div class="row sp"><h2>Rosa</h2>${on!=null?`<span class="chip online-n"><i class="dot-on"></i>Online ora: ${on}</span>`:''}</div>`;
  h += r.length ? CATS.map(([k,pl])=>{ const ids=r.filter(id=>catOf(id)===k); if (!ids.length) return '';
    return `<section class="card"><span class="lab">${pl.toUpperCase()} · ${ids.length}</span>${ids.map(id=>{ const p=S.players[id]||{}; return `<div class="row" style="padding:6px 0"><span class="num">${esc(isPl(id)?(p.number||'–'):pl[0])}</span><div style="flex:1"><b>${esc(nameOf(id))}</b>${mine(id)?' <span class="chip">Tu</span>':''}<div class="mute" style="font-size:13px">${esc(CATS.find(c=>c[0]===k)[2])}${p.manual?' · aggiunto dall\'amministratore':''}</div></div>${asAdmin()&&!mine(id)?`<button class="lnk" data-act="editP" data-id="${esc(id)}">Modifica</button>`:''}</div>`; }).join('')}</section>`; }).join('') : '<section class="card"><div class="empty">Nessuno ancora in rosa.</div></section>';
  return h;
}

// Modalità notte: solo su questo telefono (localStorage "rim-theme"); i colori scuri sono già nei token CSS (light-dark)
const isDark = () => document.documentElement.dataset.theme === 'dark';
function setDark(on){
  if (on) document.documentElement.dataset.theme = 'dark'; else delete document.documentElement.dataset.theme;
  const m = document.querySelector('meta[name=color-scheme]'); if (m) m.content = on ? 'dark' : 'light only';
  try { localStorage.setItem('rim-theme', on ? 'dark' : 'light'); } catch(_) {}
}
function vImpostazioni(){
  const me = S.players[actId()] || {}, pe = pendingP();
  let h = `<div class="row sp"><h2>Impostazioni</h2></div>`;
  h += `<section class="card"><span class="lab">IL MIO PROFILO</span><div class="row" style="padding:2px 0"><span class="num">${esc(me.number||'–')}</span><div style="flex:1"><b>${esc(me.name||S.authName)}</b><div class="mute" style="font-size:13px">${esc((CATS.find(c=>c[0]===(me.cat||'giocatore'))||[])[2]||'')}</div></div></div>
    <div class="btns"><button class="pri" data-act="me">Il mio profilo</button><button class="sec" data-act="logout">Esci</button></div></section>`;
  if (asAdmin() && pe.length) h += `<section class="card install"><b>Da approvare</b>${pe.map(id=>`<div class="row sp"><span>${esc(nameOf(id))} <span class="mute">· ${esc(CATS.find(c=>c[0]===catOf(id))[2])}</span></span><span class="row" style="gap:4px"><button class="lnk" data-act="rejP" data-id="${esc(id)}">Rifiuta</button><button class="pri" data-act="okP" data-id="${esc(id)}">Approva</button></span></div>`).join('')}</section>`;
  h += vPushCard(true) || `<section class="card"><span class="lab">NOTIFICHE</span><span class="mute">Su questo dispositivo le notifiche non sono disponibili.</span></section>`;
  h += `<section class="card"><span class="lab">ASPETTO</span><label class="ck"><input type="checkbox" data-ch="dark" ${isDark()?'checked':''}>🌙 Modalità notte (schermo più scuro)</label></section>`;
  if (asAdmin()) h += vViews();
  if (asAdmin()) h += `<section class="card"><span class="lab">AMMINISTRATORE</span><span class="mute">Aggiungi in rosa chi non usa l'app: potrai segnare tu le sue presenze.</span><button class="pri" data-act="addP">+ Aggiungi nuovo iscritto</button></section>`;
  if (asAdmin()) h += `<section class="card"><span class="lab">SQUADRA</span><form data-form="team"><label>Profilo Instagram<input name="ig" value="${esc(S.config.instagram||'')}" placeholder="@nomeprofilo"></label>
    <div class="btns"><button class="pri" type="submit">Salva</button><button class="sec" type="button" data-act="pushTest">Invia notifica di prova</button></div></form></section>`;
  return h;
}

/* ---------- scouting: statistiche di SQUADRA a bordo campo ----------
   Un tocco = un'azione, senza scegliere il giocatore. Tiri, gol, angoli, falli e cartellini anche per gli avversari ("Loro").
   Solo per gol, assist e cartellini nostri si chiede (facoltativo) il giocatore.
   Ogni tocco = {k: azione, t: 'us'|'them', s: secondi, h: tempo, p?: giocatore, a?: assist}.
   Salvati online in scout/{evento}; può usarlo qualunque iscritto approvato. */
const SC_US = [   // solo per noi
  ['Passaggi', [['pass_ok','✓ Passaggio','ok'],['pass_ko','✗ Passaggio','ko'],['cross_ok','✓ Cross','ok'],['cross_ko','✗ Cross','ko']]],
  ['Possesso', [['recov','Palla recuperata','ok'],['lost','Palla persa','ko']]]
];
const SC_BOTH = [ // noi | loro
  ['Tiri', [['on_in','In porta · area'],['on_out','In porta · fuori area'],['off_in','Fuori · area'],['off_out','Fuori · fuori area'],['blk','Tiro respinto'],['goal','⚽ Gol']]],
  ['Altro', [['corner','Calcio d\'angolo'],['foul','Fallo'],['yellow','🟨 Giallo'],['red','🟥 Rosso'],['save','Parata del portiere']]]
];
const SC_LAB = Object.assign(Object.fromEntries([...SC_US, ...SC_BOTH].flatMap(([,a])=>a.map(([k,l])=>[k,l]))), {sub:'🔁 Sostituzione', mod:'Cambio modulo', xi:'Formazione di partenza', end:'Fine del tempo'});
// Formazione in campo = la stessa di "Formazione" (events.lineups): la prima pubblicata, altrimenti la prima salvata.
const scLiveIdx = e => { const lus = getLus(e); const i = lus.findIndex(l=>l.published); return i >= 0 ? i : (lus.length ? 0 : -1); };
// Chi può entrare: solo giocatori presenti quel giorno (non assenti, non "presente come dirigenza", non altre categorie) o in panchina
const scCanEnter = (e, L) => { const field = (L.slots||[]).filter(Boolean);
  const pres = roster().filter(id=>isPl(id) && ans(id,e.id)==='si' && roleAt(id,e.id)!=='dirigente');
  return [...new Set([...(L.bench||[]).filter(id=>S.players[id]), ...pres])].filter(id=>!field.includes(id)); };
const SC_WHO = ['goal','yellow','red'];   // per questi (nostri) si chiede il giocatore
// Dati online: scout/{evento} = {acts:[{id,k,t,s,h,ts,p?,a?}], half, base, start}. Leggono e scrivono tutti gli iscritti approvati (regole).
// Firestore tiene una copia sul telefono: al campo funziona anche senza rete e si sincronizza appena torna.
const canScout = () => S.admin || !!(S.me && S.me.approved);   // tutti gli iscritti approvati (es. chi è in panchina)
let scSub = null, scSubEid = '';
function scWatch(eid){
  if (eid === scSubEid) return; if (scSub) { scSub(); scSub = null; }
  scSubEid = eid; if (!eid) return;
  scSub = onSnapshot(D('scout/'+eid), s=>{ const d = s.exists() ? s.data() : {};
    S.scout = {eid, acts:[...(d.acts||[])].sort((a,b)=>(a.ts||0)-(b.ts||0)), half:d.half||1, base:d.base||0, start:d.start||null, lock:d.lock||null};
    if (scMine(S.scout)) liveSync();
    if (S.tab==='scouting') draw(); }, e=>console.error('scout', e));
}
function scState(eid){ scWatch(eid); return S.scout && S.scout.eid===eid ? S.scout : (S.scout = {eid, acts:[], half:1, base:0, start:null}); }
const scWrite = (eid, data) => write(()=>setDoc(D('scout/'+eid), {...data, updatedAt: Date.now()}, {merge:true}));
// Un solo operatore alla volta: lock = {uid, name, at (ora del server)}. Chi segna lo rinnova ogni 30 s;
// se non viene rinnovato da 2 minuti (app chiusa, telefono spento) chiunque può prendere il posto. Le regole lo fanno rispettare.
const SC_LOCK_MS = 2*60*1000, TEAM = () => (S.leagueDef && S.leagueDef.team) || 'The Rimineser F.P.';
const tsMs = v => !v ? 0 : typeof v.toMillis === 'function' ? v.toMillis() : +new Date(v);
const scMine = d => !!(d && d.lock && d.lock.uid === S.uid);
const scFree = d => !d || !d.lock || scMine(d) || (d.lock.at && Date.now() - tsMs(d.lock.at) > SC_LOCK_MS);
const scLockBody = () => ({uid: S.uid, name: S.admin && asAdmin() ? 'Amministratore' : nameOf(actId()), at: serverTimestamp()});
setInterval(()=>{ const x = S.scout; if (x && scMine(x) && document.visibilityState==='visible')
  setDoc(D('scout/'+x.eid), {lock: scLockBody(), updatedAt: Date.now()}, {merge:true}).catch(()=>{}); }, 30*1000);
const scSecs = d => d.base + (d.start ? Math.floor((Date.now()-d.start)/1000) : 0);
const scMin = s => Math.floor(s/60)+1;
const mmss = s => String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
const scCount = (acts, k, t, h) => acts.filter(a=>a.k===k && a.t===t && (!h || a.h===h)).length;
/* ---- minuti giocati. Servono: formazione di partenza (azione k:'xi', salvata al fischio d'inizio o prima del primo cambio)
   e fine di ogni tempo (azione k:'end' con h e s). Se mancano: partenza = formazione attuale con i cambi rifatti all'indietro,
   fine del tempo = cronometro (tempo in corso) o ultima azione segnata in quel tempo. Stessa logica in tools/storico.py. */
const scOrd = A => [...A].sort((a,b)=>(a.h-b.h)||(a.s-b.s)||((a.ts||0)-(b.ts||0)));
function scXi(e, A){
  const xi = A.filter(a=>a.k==='xi').pop(); if (xi) return (xi.sl||[]).filter(Boolean);
  const li = e ? scLiveIdx(e) : -1; if (li < 0) return [];
  const f = (getLus(e)[li].slots||[]).filter(Boolean);
  for (const a of scOrd(A).filter(a=>a.k==='sub').reverse()) { const k = f.indexOf(a.p); if (k >= 0) f[k] = a.o; }
  return f;
}
function scHalfEnd(A, h, d){
  const end = A.filter(a=>a.k==='end' && a.h===h).pop(); if (end) return end.s;
  let m = Math.max(0, ...A.filter(a=>a.h===h).map(a=>a.s||0));
  if (d && d.half===h) m = Math.max(m, scSecs(d));
  return m;
}
function scMinutes(e, A, d){
  const out = {}, P = id => out[id] || (out[id] = {sec:0, on:[], inn:[], out:[], xi:false});
  let field = scXi(e, A); field.forEach(id=>P(id).xi = true);
  const subs = scOrd(A).filter(a=>a.k==='sub');
  for (const h of [1,2]) {
    const end = scHalfEnd(A, h, d); if (h===2 && !end && !subs.some(a=>a.h===2)) break;
    const from = {}; field.forEach(id=>from[id] = 0);
    for (const a of subs.filter(a=>a.h===h)) {
      const t = Math.min(a.s, end);
      if (a.o in from) { P(a.o).on.push([h, from[a.o], t]); delete from[a.o]; }
      P(a.o).out.push([h, a.s]); P(a.p).inn.push([h, a.s]); from[a.p] = t;
    }
    for (const id in from) P(id).on.push([h, from[id], end]);
    field = Object.keys(from);
  }
  for (const id in out) out[id].sec = out[id].on.reduce((n,[,a,b])=>n+Math.max(0,b-a), 0);
  return out;
}
// Chi può aver segnato/fatto assist: prima i giocatori della FORMAZIONE della partita (titolari + panchina, dalle formazioni
// pubblicate; se nessuna è pubblicata, da quelle salvate). Se non c'è formazione: i presenti, poi tutta la rosa.
function scGroups(eid){
  const e = S.events.find(x=>x.id===eid), lus = getLus(e), use = lus.some(l=>l.published) ? lus.filter(l=>l.published) : lus;
  const ok = id => id && S.players[id], uniq = a => [...new Set(a)];
  const field = uniq(use.flatMap(l=>(l.slots||[]).filter(ok))), bench = uniq(use.flatMap(l=>(l.bench||[]).filter(ok))).filter(id=>!field.includes(id));
  if (field.length || bench.length) return [['In campo', field], ['Panchina', bench]].filter(g=>g[1].length);
  const pres = roster().filter(id=>isPl(id) && ans(id,eid)==='si' && roleAt(id,eid)!=='dirigente');
  return [[pres.length ? 'Presenti (nessuna formazione salvata)' : 'Rosa (nessuna formazione salvata)', pres.length ? pres : squad()]];
}
function scPlayers(eid){ return scGroups(eid).flatMap(g=>g[1]); }
function vScouting(){
  const matches = [...upcoming(), ...past()].filter(e=>e.type==='partita');
  if (!matches.length) return `<h2>Scouting</h2><div class="empty">Nessuna partita in calendario.</div>`;
  const eid = (S.scoutEid && matches.some(m=>m.id===S.scoutEid)) ? S.scoutEid : (upcoming().find(e=>e.type==='partita')||matches[0]).id;
  const e = matches.find(m=>m.id===eid), d = scState(eid), A = d.acts, secs = scSecs(d);
  const opp = esc(short(e.opponent||'Avversari')), us = esc(TEAM()), mine = scMine(d), free = scFree(d);
  const gUs = scCount(A,'goal','us'), gThem = scCount(A,'goal','them');
  const btn = (k,l,c,t) => { const n = scCount(A,k,t); return `<button class="sc-a ${c}" data-act="scAdd" data-k="${k}" data-t="${t}" ${mine?'':'disabled'}>${l}<i>${n||''}</i></button>`; };
  const who = d.lock && d.lock.name ? esc(d.lock.name) : 'qualcuno';
  const lockBar = mine ? `<div class="sc-lock on"><span>✍️ Stai facendo lo scouting di questa partita</span><button class="lnk" data-act="scLeave">Lascia</button></div>`
    : free ? `<div class="sc-lock"><span>Nessuno sta facendo lo scouting di questa partita.</span><button class="pri" data-act="scTake">✋ Segna tu</button></div>`
    : `<div class="sc-lock busy"><span>🔒 <b>${who}</b> sta facendo lo scouting di questa partita: puoi solo guardare.</span></div>`;
  let h = `<div class="row sp"><h2>Scouting</h2><button class="sec st-btn" data-act="go" data-t="statistiche">📂 Statistiche partite</button></div>
  <section class="card"><select data-ch="scev" aria-label="Partita">${matches.map(m=>`<option value="${esc(m.id)}" ${m.id===eid?'selected':''}>${esc(fmtD(m)||'')} – ${esc(evName(m))}</option>`).join('')}</select>
    <div class="sc-score"><span>${us}</span><b>${gUs} – ${gThem}</b><span>${opp}</span></div>
    <div class="sc-clock"><span class="sc-half">${d.half}° tempo</span><span class="sc-time" id="scTime">${mmss(secs)}</span></div>
    ${mine?`<div class="sc-cbtn"><button class="${d.start?'sec':'pri'}" data-act="scClock">${d.start?'⏸ Pausa':(secs?'▶ Riprendi':'▶ Avvia')}</button>
      <button class="sec" data-act="scHalf">${d.half===1?'Passa al 2° tempo':'Torna al 1° tempo'}</button>
      ${d.half===2?(A.some(a=>a.k==='end'&&a.h===2)?`<span class="chip">🏁 Partita finita</span>`:`<button class="sec" data-act="scFine">🏁 Fine partita</button>`):''}
      ${secs||d.start?`<button class="lnk" data-act="scClockReset">Azzera cronometro</button>`:''}</div>`:''}
    ${lockBar}</section>`;
  // azioni solo nostre
  h += `<section class="card"><span class="lab">${us.toUpperCase()}</span>${SC_US.map(([g,a])=>`<div class="sc-g"><span class="mute" style="font-size:13px;font-weight:600">${g}</span><div class="sc-acts">${a.map(([k,l,c])=>btn(k,l,c,'us')).join('')}</div></div>`).join('')}</section>`;
  // azioni per noi e per loro, affiancate
  h += `<section class="card"><div class="sc-vs"><span class="lab">${us.toUpperCase()}</span><span class="lab" style="text-align:right">${opp.toUpperCase()}</span></div>
    ${SC_BOTH.map(([g,a])=>`<div class="sc-g"><span class="mute" style="font-size:13px;font-weight:600">${g}</span>${a.map(([k,l])=>`<div class="sc-acts">${btn(k,l,k==='goal'?'goal':'us','us')}${btn(k,l,k==='goal'?'goalthem':'them','them')}</div>`).join('')}</div>`).join('')}
    <div class="btns"><button class="sec" data-act="scUndo" ${A.length&&mine?'':'disabled'}>↶ Annulla ultima</button></div>
    ${A.length?`<div class="sc-log">${A.slice(-5).reverse().map(a=>`<div><b>${a.h}T ${scMin(a.s)}'</b> ${a.k==='xi' ? 'Fischio d\'inizio · formazione di partenza salvata' : a.k==='end' ? (a.h===1 ? 'Fine 1° tempo' : '🏁 Fine partita') : a.k==='sub' ? `🔁 Esce ${esc(nameOf(a.o))}, entra ${esc(nameOf(a.p))}` : a.k==='mod' ? `Modulo ${esc(a.m||'')}` : `${a.t==='us'?esc(TEAM()):opp} · ${esc(SC_LAB[a.k]||a.k)}${a.p?' · '+esc(nameOf(a.p)):''}`}${a.k==='goal'&&scGoalNote(a)?' ('+esc(scGoalNote(a))+')':''}</div>`).join('')}</div>`:''}</section>`;
  // formazione in campo (condivisa con la pagina Formazione): sotto i tasti delle azioni, che devono restare a portata di dito
  { const li = scLiveIdx(e), L = li >= 0 ? getLus(e)[li] : null, locked = luLocked(e);
    const chip = id => `<span class="chip">${esc(S.players[id]?.number ? S.players[id].number+' ' : '')}${esc(short(nameOf(id)))}</span>`;
    h += `<section class="card"><div class="row sp"><span class="lab">FORMAZIONE IN CAMPO</span>${L?`<span class="chip">${esc(L.module||'')}</span>`:''}</div>`;
    if (!L) h += `<span class="mute">Per questa partita non c'è ancora una formazione.</span>`;
    else h += `<div class="names">${(L.slots||[]).filter(id=>id && S.players[id]).map(chip).join('') || '<span class="mute">Nessun titolare inserito.</span>'}</div>
      <div><span class="mute" style="font-size:13px;font-weight:600">Panchina</span><div class="names">${(L.bench||[]).filter(id=>S.players[id]).map(chip).join('') || '<span class="mute">—</span>'}</div></div>`;
    if ((mine || canLineup()) && !locked) h += `<div class="sc-cbtn">${L && mine?`<button class="pri" data-act="scSubStart">🔁 Sostituzione</button><button class="sec" data-act="scModStart">Cambia modulo</button>`:''}
      <button class="${L?'lnk':'pri'}" data-act="scEditLu" data-e="${esc(e.id)}">${L?'✏️ Modifica formazione':'✏️ Inserisci formazione'}</button></div>`;
    if (locked && L) h += `<span class="mute" style="font-size:13px">🔒 Formazione bloccata (5 ore dopo l'inizio).</span>`;
    h += `</section>`; }
  h += scSummary(e, A, us, opp, mine);
  h += scMinCard(e, A, d);
  h += scCharts(A, TEAM(), e.opponent || 'Avversari');
  return h;
}
// riquadro MINUTI GIOCATI: per ogni giocatore minuti totali, quando era in campo, quando è entrato/uscito
const scM = s => Math.round(s/60);
function scMinCard(e, A, d){
  const M = scMinutes(e, A, d), ids = Object.keys(M).filter(id=>S.players[id] || M[id].sec);
  if (!ids.length) return '';
  ids.sort((a,b)=>(M[b].sec-M[a].sec) || nameOf(a).localeCompare(nameOf(b)));
  const fin = A.some(a=>a.k==='end' && a.h===2), live = !fin && (d.start || d.base);
  const row = id => { const m = M[id];
    const per = m.on.map(([h,a,b])=>`${h}T ${scM(a)}'–${scM(b)}'`).join(' · ') || 'non è entrato';
    const ev = [...m.inn.map(([h,s])=>[h,s,'entrato']), ...m.out.map(([h,s])=>[h,s,'uscito'])].sort((a,b)=>a[0]-b[0]||a[1]-b[1]).map(([h,s,w])=>`${w} ${h}T ${scM(s)}'`).join(' · ');
    return `<tr><td>${esc(short(nameOf(id)))}${m.xi?'':' <span class="mute">(subentrato)</span>'}<br><span class="mute">${per}${ev?' · '+ev:''}</span></td><td><b>${scM(m.sec)}'</b></td></tr>`; };
  return `<section class="card"><span class="lab">MINUTI GIOCATI</span>
    <span class="mute" style="font-size:13px">${fin ? 'Partita finita.' : live ? 'Partita in corso: i minuti crescono col cronometro.' : 'Dalla formazione di partenza e dalle sostituzioni.'}</span>
    <table class="sc-tab sc-min"><tbody>${ids.map(row).join('')}</tbody></table></section>`;
}
// fine di un tempo: azione k:'end' {h, s} (serve per i minuti giocati); se c'è già, si aggiorna
function scEnd(x, h){
  const s = scSecs(x), old = x.acts.find(a=>a.k==='end' && a.h===h);
  if (old) { x.acts = x.acts.filter(a=>a!==old); write(()=>updateDoc(D('scout/'+x.eid), {acts: arrayRemove(old)})); }
  const a = {id:Math.random().toString(36).slice(2,9), k:'end', t:'us', s, h, ts:Date.now()};
  x.acts.push(a); write(()=>setDoc(D('scout/'+x.eid), {acts: arrayUnion(a), updatedAt: Date.now()}, {merge:true}));
}
/* ---------- STATISTICHE PARTITE: tutte le partite di cui si è fatto lo scouting (scheda "statistiche").
   Si apre dallo Scouting ("📂 Statistiche partite") e dall'Archivio. Legge la raccolta scout (iscritti approvati) solo mentre è aperta.
   Per ogni partita: risultato, riepilogo, cartellini, sostituzioni, minuti giocati, grafici, e i dati grezzi da scaricare
   (CSV per Excel con tutte le azioni; JSON completo). La copia di sicurezza senza nomi è nel ramo "storico" del repository (ogni notte). */
let stSub = null;
function stWatch(on){
  if (on && !stSub) stSub = onSnapshot(C('scout'), s=>{ S.scoutAll = Object.fromEntries(s.docs.map(d=>[d.id, d.data()])); if (S.tab==='statistiche') draw(); }, e=>console.error('statistiche', e));
  if (!on && stSub) { stSub(); stSub = null; }
}
const stActs = d => [...((d && d.acts) || [])].sort((a,b)=>(a.h-b.h)||(a.s-b.s)||((a.ts||0)-(b.ts||0)));
const stPlayed = d => stActs(d).some(a=>!['xi','end'].includes(a.k));
function stEvent(eid){ return S.events.find(x=>x.id===eid) || {id:eid, type:'partita', opponent:'Avversari'}; }
function stMatches(){
  return Object.entries(S.scoutAll||{}).filter(([,d])=>stPlayed(d)).map(([eid,d])=>({eid, d, e:stEvent(eid)})).sort((a,b)=>evT(b.e)-evT(a.e));
}
function vStatistiche(){
  if (!S.scoutAll) return `<h2>Statistiche partite</h2><div class="empty">Caricamento…</div>`;
  const list = stMatches();
  if (S.stEid && S.scoutAll[S.stEid]) return vStReport(S.stEid);
  let h = `<button class="lnk" style="align-self:flex-start" data-act="go" data-t="scouting">‹ Scouting</button><h2>Statistiche partite</h2>`;
  if (!list.length) return h + `<div class="empty">Qui trovi tutte le partite di cui avete fatto lo scouting. Ancora nessuna.</div>`;
  h += `<section class="card"><span class="mute" style="font-size:13px">${list.length} ${list.length===1?'partita analizzata':'partite analizzate'}. Tocca una partita per vedere tutte le statistiche.</span>
    <button class="sec" data-act="stDlAll">⬇️ Scarica tutti i dati (JSON)</button></section>`;
  h += list.map(({eid, d, e})=>{ const A = stActs(d), gu = scCount(A,'goal','us'), gt = scCount(A,'goal','them'), out = gu>gt?'w':gu===gt?'d':'l';
    const n = A.filter(a=>!['xi','end','sub','mod'].includes(a.k)).length;
    return `<button class="card st-row" data-act="stOpen" data-e="${esc(eid)}"><span class="st-main"><span class="mute" style="font-size:13px">${esc([e.uisp ? e.uisp+'ª giornata' : '', fmtD(e)].filter(Boolean).join(' · '))}</span>
      <b class="cond" style="font-size:20px">${esc(evName(e))}</b><span class="mute" style="font-size:13px">${n} azioni segnate</span></span>
      <span class="lc-res ${out}">${gu}–${gt}</span><span class="lc-go" aria-hidden="true">›</span></button>`; }).join('');
  return h;
}
function vStReport(eid){
  const d = S.scoutAll[eid], A = stActs(d), e = stEvent(eid), us = esc(TEAM()), opp = esc(short(e.opponent||'Avversari'));
  const gu = scCount(A,'goal','us'), gt = scCount(A,'goal','them'), dd = {half:d.half||2, base:d.base||0, start:null};
  let h = `<button class="lnk" style="align-self:flex-start" data-act="stBack">‹ Tutte le partite</button>
  <section class="card"><span class="mute" style="font-size:13px">${esc([e.uisp ? e.uisp+'ª giornata' : '', fmtD(e,{weekday:'long',day:'numeric',month:'long'}), e.time, e.location].filter(Boolean).join(' · '))}</span>
    <div class="sc-score"><span>${us}</span><b>${gu} – ${gt}</b><span>${opp}</span></div>
    <div class="btns"><button class="sec" style="flex:1" data-act="stDl" data-e="${esc(eid)}" data-f="csv">⬇️ File Excel (CSV)</button><button class="sec" style="flex:1" data-act="stDl" data-e="${esc(eid)}" data-f="json">⬇️ File completo (JSON)</button></div></section>`;
  h += scSummary(e, A, us, opp, false);
  h += scMinCard(e, A, dd);
  h += scCharts(A, TEAM(), e.opponent || 'Avversari');
  return h;
}
// dati grezzi: CSV (una riga per azione, separatore ";" per Excel in italiano) e JSON completo con i nomi (resta sul telefono di chi scarica)
const stName = id => id ? nameOf(id) : '';
// nomi chiari per il file CSV (sui tasti ✓/✗ distinguono riuscito/sbagliato)
const ST_NAME = {pass_ok:'Passaggio riuscito', pass_ko:'Passaggio sbagliato', cross_ok:'Cross riuscito', cross_ko:'Cross sbagliato', recov:'Palla recuperata', lost:'Palla persa',
  on_in:'Tiro in porta da area', on_out:'Tiro in porta da fuori area', off_in:'Tiro fuori da area', off_out:'Tiro fuori da fuori area', blk:'Tiro respinto', goal:'Gol',
  corner:"Calcio d'angolo", foul:'Fallo', yellow:'Giallo', red:'Rosso', save:'Parata', sub:'Sostituzione', mod:'Cambio modulo'};
function stCsv(eid){
  const d = S.scoutAll[eid], e = stEvent(eid), HOW = {assist:'su assist', rig:'rigore', pun:'punizione', ang:"calcio d'angolo diretto", pers:'senza assist'};
  const rows = [['Partita','Data','Tempo','Minuto','Secondi','Squadra','Azione','Giocatore','Assist','Come','Esce','Entra','Modulo']];
  for (const a of stActs(d)) { if (a.k==='xi') continue;
    rows.push([evName(e), e.date||'', a.h, scMin(a.s||0), a.s||0, a.t==='us'?TEAM():(e.opponent||'Avversari'), a.k==='end'?(a.h===1?'Fine 1° tempo':'Fine partita'):(ST_NAME[a.k]||(SC_LAB[a.k]||a.k).replace(/^[^\wÀ-ÿ]+/,'')),
      a.k==='sub'?'':stName(a.p), stName(a.a), HOW[a.g]||'', a.k==='sub'?stName(a.o):'', a.k==='sub'?stName(a.p):'', a.m||'']); }
  return '﻿' + rows.map(r=>r.map(v=>{ const t = String(v ?? ''); return /[;"\n]/.test(t) ? '"'+t.replace(/"/g,'""')+'"' : t; }).join(';')).join('\r\n');
}
function stJson(eid){
  const d = S.scoutAll[eid], e = stEvent(eid), ids = new Set();
  stActs(d).forEach(a=>['p','a','o'].forEach(k=>a[k] && ids.add(a[k]))); getLus(e).forEach(l=>[...(l.slots||[]), ...(l.bench||[])].forEach(x=>x && ids.add(x)));
  const M = scMinutes(e, stActs(d), {half:d.half||2, base:d.base||0, start:null});
  return {partita:{id:eid, giornata:e.uisp||null, avversario:e.opponent||'', data:e.date||'', ora:e.time||'', campo:e.location||''},
    risultato:{[TEAM()]:scCount(stActs(d),'goal','us'), [e.opponent||'Avversari']:scCount(stActs(d),'goal','them')},
    giocatori:Object.fromEntries([...ids].map(id=>[id, {nome:nameOf(id), numero:S.players[id]?.number||''}])),
    formazioni:getLus(e), azioni:stActs(d).map(({id,k,t,h,s,ts,p,a,g,o,m,pm,sl,b})=>({id,k,t,h,s,ts,p,a,g,o,m,pm,sl,b})),
    minuti:Object.fromEntries(Object.entries(M).map(([id,m])=>[id, {nome:nameOf(id), secondi:m.sec, minuti:Math.round(m.sec/60), titolare:m.xi, in_campo:m.on.map(([h,a,b])=>({tempo:h, da:a, a:b}))}]))};
}
function stSave(name, text, type){
  const url = URL.createObjectURL(new Blob([text], {type})), a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url), 2000);
}
const stFile = eid => { const e = stEvent(eid); return `scouting-${e.date||eid}-${String(e.opponent||eid).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')}`; };
// riepilogo di una partita (Scouting e Statistiche partite): us/opp già pronti per l'HTML, mine = chi fa lo scouting (può azzerare)
function scSummary(e, A, us, opp, mine){
  // riepilogo per tempo: istogrammi verticali (scelta dell'amministratore, al posto della tabella); 1° T / 2° T / Tot. con i tasti
  const sh = [1,2,0].includes(S.scSumH) ? S.scSumH : 0, hh = sh || null;
  const shots = (t,h) => ['on_in','on_out','off_in','off_out','blk','goal'].reduce((n,k)=>n+scCount(A,k,t,h),0);
  const onT = (t,h) => scCount(A,'on_in',t,h)+scCount(A,'on_out',t,h)+scCount(A,'goal',t,h);
  const both = (k) => [scCount(A,k,'us',hh), scCount(A,k,'them',hh)];
  const vsRows = [['Tiri', [shots('us',hh), shots('them',hh)]], ['In porta', [onT('us',hh), onT('them',hh)]], ['Angoli', both('corner')], ['Falli', both('foul')], ['Parate', both('save')]];
  const usRows = [['Passaggi\nriusciti', [scCount(A,'pass_ok','us',hh)]], ['Passaggi\nerrati', [scCount(A,'pass_ko','us',hh)]], ['Recuperi', [scCount(A,'recov','us',hh)]],
    ['Palle\nperse', [scCount(A,'lost','us',hh)]], ['Tiri\nda area', [scCount(A,'on_in','us',hh)+scCount(A,'off_in','us',hh)]], ['Tiri fuori\narea', [scCount(A,'on_out','us',hh)+scCount(A,'off_out','us',hh)]]];
  const pOk = scCount(A,'pass_ok','us',hh), pKo = scCount(A,'pass_ko','us',hh);
  const scorers = A.filter(a=>a.k==='goal' && a.t==='us'), subs = A.filter(a=>a.k==='sub'), cards = A.filter(a=>a.k==='yellow'||a.k==='red');
  return `<section class="card"><span class="lab">RIEPILOGO</span>
    <div class="vs-tabs" role="group" aria-label="Tempo">${[[1,'1° T'],[2,'2° T'],[0,'Tot.']].map(([v,l])=>`<button class="${sh===v?'on':''}" aria-pressed="${sh===v}" data-act="scSum" data-h="${v}">${l}</button>`).join('')}</div>
    <div class="sc-legend"><span><i class="us"></i>${us}</span><span><i class="them"></i>${opp}</span></div>
    ${colBars(vsRows, [TEAM(), e.opponent||'Avversari'], 110)}
    <b style="margin-top:6px">${us}</b>${pOk+pKo?`<span class="mute" style="font-size:13px">Passaggi riusciti: ${Math.round(pOk/(pOk+pKo)*100)}%</span>`:''}
    ${radar2(usRows.map(([l,vs])=>({l, u:vs[0], t:0})), '', '', TEAM(), '', {single:true, big:true, ticks:true})}
    ${scorers.length?`<div><b>Marcatori</b><div class="sc-log">${scorers.map(a=>`<div><b>${a.h}T ${scMin(a.s)}'</b> ${a.p?esc(nameOf(a.p)):'gol'}${a.k==='goal'&&scGoalNote(a)?' ('+esc(scGoalNote(a))+')':''}</div>`).join('')}</div></div>`:''}
    ${cards.length?`<div><b>Cartellini</b><div class="sc-log">${cards.map(a=>`<div><b>${a.h}T ${scMin(a.s)}'</b> ${a.k==='red'?'🟥':'🟨'} ${a.t==='us'?(a.p?esc(nameOf(a.p)):us):opp}</div>`).join('')}</div></div>`:''}
    ${subs.length?`<div><b>Sostituzioni</b><div class="sc-log">${subs.map(a=>`<div><b>${a.h}T ${scMin(a.s)}'</b> esce ${esc(nameOf(a.o))} · entra ${esc(nameOf(a.p))}</div>`).join('')}</div></div>`:''}
    ${A.length&&mine?`<button class="lnk" data-act="scReset">Azzera i dati di questa partita</button>`:''}</section>`;
}
// come è nato un nostro gol: g = 'assist' | 'rig' | 'pun' | 'ang' (calcio d'angolo diretto) | 'pers' (nessun assist)
const SC_HOW = [['assist','👟 Su assist'],['rig','Su rigore'],['pun','Su calcio di punizione'],['ang','Da calcio d\'angolo diretto'],['pers','Senza assist']];
/* ---------- DIRETTA (pagina Live) ----------
   Chi fa lo scouting copia lo stato della partita in live/{evento} (leggibile da chiunque, anche senza account: regole).
   Dentro NON ci sono nomi: solo id dei giocatori e numero di maglia (pn/an/on). Gli iscritti vedono i nomi (da players),
   chi non è registrato vede "n. 7". La diretta mostrata è l'ultima aggiornata (query su updatedAt). */
let liveT = null;
function liveSync(){ clearTimeout(liveT); liveT = setTimeout(()=>{ const b = liveBody(); if (b) setDoc(D('live/'+b.eid), b).catch(e=>console.error('live', e)); }, 500); }
function liveBody(){
  const x = S.scout, e = x && S.events.find(v=>v.id===x.eid); if (!e || !scMine(x)) return null;
  const li = scLiveIdx(e), L = li >= 0 ? getLus(e)[li] : null, num = id => String(S.players[id]?.number || '');
  const KEEP = ['id','k','t','s','h','ts','p','a','g','o','m','pm'];
  const acts = x.acts.filter(a=>a.k!=='xi').map(a=>{ const o = {}; KEEP.forEach(k=>{ if (a[k]!=null && a[k]!=='') o[k] = a[k]; });
    if (o.p) o.pn = num(o.p); if (o.a) o.an = num(o.a); if (o.o) o.on = num(o.o); return o; });
  const pl = id => ({id, n:num(id)});
  return { eid:x.eid, us:TEAM(), opp:e.opponent||'Avversari', date:e.date||'', time:e.time||'', field:e.location||'', half:x.half, base:x.base||0, start:x.start||null,
    ended: x.acts.some(a=>a.k==='end' && a.h===2), gu: scCount(x.acts,'goal','us'), gt: scCount(x.acts,'goal','them'), acts,
    lu: L ? {m:L.module||'', f:(L.slots||[]).filter(Boolean).map(pl), b:(L.bench||[]).filter(Boolean).map(pl)} : null, updatedAt: serverTimestamp() };
}
let liveSub = null;
function liveWatch(on){
  if (on && !liveSub) liveSub = onSnapshot(query(C('live'), orderBy('updatedAt','desc'), limit(1)), s=>{ S.live = s.docs[0] ? s.docs[0].data() : null; S.liveOk = true; draw(); },
    e=>{ console.error('live', e); S.liveOk = true; draw(); });
  if (!on && liveSub) { liveSub(); liveSub = null; }
}
const lvSecs = L => (L.base||0) + (L.start ? Math.max(0, Math.floor((Date.now()-L.start)/1000)) : 0);
// iscritti: nome e cognome; chi non è registrato: solo il numero di maglia
const lvWho = (id, n) => S.phase==='app' && S.players[id] ? nameOf(id) : n ? 'n. '+n : 'giocatore';
function vLive(){
  if (!S.liveOk) return `<div class="empty">Caricamento della diretta…</div>`;
  const L = S.live;
  if (!L) return `<h2>Diretta</h2><div class="empty">Nessuna partita in diretta al momento. Quando qualcuno fa lo scouting di una partita, qui la segui in tempo reale.</div>`;
  const A = L.acts || [], us = esc(L.us||TEAM()), opp = esc(L.opp||'Avversari'), when = tsMs(L.updatedAt);
  const end1 = A.some(a=>a.k==='end' && a.h===1), h2acts = A.some(a=>a.h===2 && a.k!=='end');
  const st = L.ended ? ['fin','Finita'] : L.start ? ['on','● In diretta'] : (L.half===2 && end1 && !h2acts && !L.base) ? ['pau','Intervallo'] : (A.length || L.base) ? ['pau','In pausa'] : ['pre','Non ancora iniziata'];
  const old = !L.ended && when && Date.now() - when > 6*3600*1000;
  const day = L.date ? new Date(L.date+'T12:00').toLocaleDateString('it-IT',{weekday:'long',day:'numeric',month:'long'}) : '';
  let h = `<div class="row sp"><h2>Diretta</h2><span class="lv-st ${st[0]}">${st[1]}</span></div>
  <section class="card lv-score"><span class="mute" style="font-size:13px;text-transform:capitalize">${esc(day)}${L.time?' · ore '+esc(L.time):''}${L.field?' · '+esc(L.field):''}</span>
    <div class="sc-score"><span>${us}</span><b>${L.gu||0} – ${L.gt||0}</b><span>${opp}</span></div>
    <div class="sc-clock"><span class="sc-half">${L.ended?'Fine partita':L.half+'° tempo'}</span><span class="sc-time" id="lvTime" data-b="${L.base||0}" data-s="${L.start||''}">${mmss(lvSecs(L))}</span></div>
    ${old?`<span class="mute" style="font-size:13px">Ultimo aggiornamento: ${esc(new Date(when).toLocaleString('it-IT',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}))}</span>`:''}</section>`;
  // cronaca: i momenti importanti, dal più recente
  const min = a => `${a.h}T ${scMin(a.s||0)}'`;
  const how = a => a.g==='rig' ? 'su rigore' : a.g==='pun' ? 'su punizione' : a.g==='ang' ? 'da calcio d\'angolo diretto' : a.a ? 'assist '+lvWho(a.a, a.an) : '';
  const line = a => a.k==='goal' ? (a.t==='us' ? `<b>⚽ GOL ${us}!</b> ${a.p?esc(lvWho(a.p, a.pn)):''}${how(a)?` <span class="mute">(${esc(how(a))})</span>`:''}` : `<b>⚽ Gol ${opp}</b>`)
    : a.k==='yellow' ? `🟨 Giallo ${a.t==='us'?us+(a.p?' · '+esc(lvWho(a.p, a.pn)):''):opp}`
    : a.k==='red' ? `🟥 Rosso ${a.t==='us'?us+(a.p?' · '+esc(lvWho(a.p, a.pn)):''):opp}`
    : a.k==='sub' ? `🔁 Sostituzione: esce ${esc(lvWho(a.o, a.on))}, entra ${esc(lvWho(a.p, a.pn))}`
    : a.k==='mod' ? `Cambio modulo: ${esc(a.m||'')}`
    : a.k==='end' ? `<b>${a.h===1?'Fine 1° tempo':'🏁 Fine partita'}</b>` : '';
  const key = A.filter(a=>['goal','yellow','red','sub','mod','end'].includes(a.k)).slice().reverse();
  h += `<section class="card"><span class="lab">CRONACA</span>${key.length ? `<div class="lv-log lv-scroll" tabindex="0" aria-label="Cronaca della partita">${key.map(a=>`<div><span class="lv-min">${min(a)}</span><span>${line(a)}</span></div>`).join('')}</div>` : '<span class="mute">Ancora niente da raccontare.</span>'}</section>`;
  // statistiche dal vivo
  const c = (k,t) => A.filter(a=>a.k===k && a.t===t).length, sum = (ks,t) => ks.reduce((n,k)=>n+c(k,t),0);
  const SH = ['on_in','on_out','off_in','off_out','blk','goal'], ON = ['on_in','on_out','goal'];
  const pOk = c('pass_ok','us'), pKo = c('pass_ko','us'), xOk = c('cross_ok','us'), xKo = c('cross_ko','us');
  h += `<section class="card"><span class="lab">STATISTICHE</span><div class="sc-legend"><span><i class="us"></i>${us}</span><span><i class="them"></i>${opp}</span></div>
    ${colBars([['Tiri',[sum(SH,'us'),sum(SH,'them')]],['In porta',[sum(ON,'us'),sum(ON,'them')]],['Angoli',[c('corner','us'),c('corner','them')]],['Falli',[c('foul','us'),c('foul','them')]],['Parate',[c('save','us'),c('save','them')]]], [L.us||TEAM(), L.opp||'Avversari'], 90)}
    <span class="lv-sub">TIRI</span>
    ${colBars([['Da area',[c('on_in','us')+c('off_in','us'),c('on_in','them')+c('off_in','them')]],['Fuori\narea',[c('on_out','us')+c('off_out','us'),c('on_out','them')+c('off_out','them')]],['Fuori\nporta',[c('off_in','us')+c('off_out','us'),c('off_in','them')+c('off_out','them')]],['Respinti',[c('blk','us'),c('blk','them')]],['Gol',[c('goal','us'),c('goal','them')]]], [L.us||TEAM(), L.opp||'Avversari'], 90)}
    <div class="lv-us">${[['us',us],['them',opp]].map(([t,n])=>{ const tot = sum(SH,t), on = sum(ON,t); return `<span>Precisione ${n}: <b>${tot ? Math.round(on/tot*100)+'%' : '–'}</b>${tot ? ` <span class="mute">(${on} in porta su ${tot})</span>` : ''}</span>`; }).join('')}</div>
    <div class="lv-us"><b>${us}</b><span>Passaggi riusciti <b>${pOk}</b> su ${pOk+pKo}${pOk+pKo?` (${Math.round(pOk/(pOk+pKo)*100)}%)`:''}</span><span>Cross riusciti <b>${xOk}</b> su ${xOk+xKo}</span><span>Palle recuperate <b>${c('recov','us')}</b> · perse <b>${c('lost','us')}</b></span></div></section>`;
  // formazione in campo
  if (L.lu && (L.lu.f||[]).length) { const chip = p => `<span class="chip">${esc(S.phase==='app' && S.players[p.id] ? (p.n?p.n+' ':'')+short(nameOf(p.id)) : p.n ? 'n. '+p.n : '—')}</span>`;
    h += `<section class="card"><div class="row sp"><span class="lab">FORMAZIONE IN CAMPO</span>${L.lu.m?`<span class="chip">${esc(L.lu.m)}</span>`:''}</div>
      <div class="names">${L.lu.f.map(chip).join('')}</div>${(L.lu.b||[]).length?`<div><span class="mute" style="font-size:13px;font-weight:600">Panchina</span><div class="names">${L.lu.b.map(chip).join('')}</div></div>`:''}</section>`; }
  return h;
}
// chi non è registrato: solo la diretta, con il tasto per accedere
function vGuest(){
  return `<header class="top"><img class="crestimg" src="icons/logo-256.png" alt="" width="46" height="46"><div class="grow"><h1>THE RIMINESER F.P.</h1><small>Diretta · Calcio a 7</small></div>
    <button class="modepill" data-act="guestOff">Accedi</button></header><main class="lv-main">${vLive()}</main>`;
}
const scGoalNote = a => a.g==='assist' || (!a.g && a.a) ? (a.a ? 'assist '+nameOf(a.a) : 'su assist') : a.g==='rig' ? 'rigore' : a.g==='pun' ? 'punizione' : a.g==='ang' ? 'calcio d\'angolo diretto' : '';
function scAskHow(i){
  const a = S.scout.acts[i]; if (!a) return;
  openSheet(`${head('Com\'è nato il gol?')}${a.p?`<p class="mute" style="margin:0">⚽ ${esc(nameOf(a.p))}</p>`:''}<div class="sc-how">${SC_HOW.map(([v,l])=>`<button class="sec" data-act="scHow" data-i="${i}" data-v="${v}">${l}</button>`).join('')}</div>
    <button class="lnk" data-act="scHow" data-i="${i}" data-v="">Salta</button>`);
}
// dopo gol/cartellino nostro: chi è stato? (facoltativo)
function scAsk(i, field){
  const x = S.scout, a = x.acts[i], groups = scGroups(x.eid).map(([l,ids])=>[l, ids.filter(id=>id!==a.p)]).filter(g=>g[1].length);
  const q = field==='a' ? 'Assist di chi?' : a.k==='goal' ? 'Chi ha segnato?' : `${SC_LAB[a.k]} a chi?`;
  const pl = id => `<button class="sc-pl" data-act="scPick" data-i="${i}" data-f="${field}" data-id="${esc(id)}"><b>${esc(S.players[id]?.number||'–')}</b><span>${esc(short(nameOf(id)))}</span></button>`;
  openSheet(`${head(q)}${groups.map(([l,ids])=>`<span class="lab">${esc(l.toUpperCase())}</span><div class="sc-players">${ids.map(pl).join('')}</div>`).join('')}
    <button class="sec" data-act="scPick" data-i="${i}" data-f="${field}" data-id="">${field==='a'?'Nessun assist':'Salta'}</button>`);
}
function scSubSheet(step, outId){
  const x = S.scout, e = S.events.find(v=>v.id===x.eid), li = scLiveIdx(e), L = getLus(e)[li]; if (!L) return;
  const btn = (id, extra) => `<button class="sc-pl" data-act="scSubPick" data-step="${step}" data-id="${esc(id)}" ${extra||''}><b>${esc(S.players[id]?.number||'–')}</b><span>${esc(short(nameOf(id)))}</span></button>`;
  if (step==='out') { const field = (L.slots||[]).filter(id=>id && S.players[id]);
    return openSheet(`${head('🔁 Chi esce?')}${field.length?`<div class="sc-players">${field.map(id=>btn(id)).join('')}</div>`:'<p class="mute">Nessun titolare in campo.</p>'}`); }
  const cand = scCanEnter(e, L);
  openSheet(`${head('🔁 Chi entra?')}<p class="mute" style="margin:0">Esce ${esc(nameOf(outId))} · ${x.half}° tempo, ${scMin(scSecs(x))}'</p>
    ${cand.length?`<div class="sc-players">${cand.map(id=>btn(id, `data-out="${esc(outId)}"`)).join('')}</div>`:'<p class="mute">Nessun giocatore presente disponibile: solo chi ha detto "Presente" (o è in panchina) può entrare.</p>'}`);
}
function scModSheet(){
  const x = S.scout, e = S.events.find(v=>v.id===x.eid), L = getLus(e)[scLiveIdx(e)]; if (!L) return;
  openSheet(`${head('Cambia modulo')}<div class="sc-how">${Object.keys(MODS).map(m=>`<button class="${m===L.module?'pri':'sec'}" data-act="scModPick" data-m="${m}">${m}</button>`).join('')}</div>`);
}
// scrive la formazione aggiornata (stessa di "Formazione") e registra l'azione nello scouting
// salva una volta sola la formazione di partenza (azione k:'xi'): al fischio d'inizio o prima del primo cambio
function scEnsureXi(x, e){
  if (!x || !e || x.acts.some(a=>a.k==='xi')) return; const li = scLiveIdx(e); if (li < 0) return;
  const L = getLus(e)[li], a = {id:Math.random().toString(36).slice(2,9), k:'xi', t:'us', s:0, h:1, ts:Date.now(), li, m:L.module||'', sl:[...(L.slots||[])], b:[...(L.bench||[])]};
  x.acts.unshift(a); write(()=>setDoc(D('scout/'+x.eid), {acts: arrayUnion(a), updatedAt: Date.now()}, {merge:true}));
}
async function scSaveLu(e, li, L, act){
  scEnsureXi(S.scout, e);
  const lus = getLus(e).map((l,i)=>i===li ? L : l), x = S.scout;
  if (!(await write(()=>setDoc(D('events/'+e.id), {lineups:lus, lockAt:lockAtFor(e)}, {merge:true})))) return false;
  const a = {id:Math.random().toString(36).slice(2,9), t:'us', s:scSecs(x), h:x.half, ts:Date.now(), ...act};
  x.acts.push(a); write(()=>setDoc(D('scout/'+x.eid), {acts: arrayUnion(a), updatedAt: Date.now()}, {merge:true})); draw(); return true;
}
/* ---- grafici dello scouting (SVG semplici, nessuna libreria). Colori: The Rimineser = --sc-us (rosso squadra),
   avversari = --sc-them (blu); coppia validata (CVD/contrasto) in chiaro e in modalità notte. Tocca una barra o un punto per il valore. */
const SC_SHOTS = ['on_in','on_out','off_in','off_out','blk','goal'];
function scRadar(A, us, opp){
  const axes = [['Gol',['goal']],['Tiri',SC_SHOTS],['In porta',['on_in','on_out','goal']],['Angoli',['corner']],['Parate',['save']],['Falli',['foul']]];
  const val = (t, ks) => A.filter(a=>a.t===t && ks.includes(a.k)).length;
  return radar2(axes.map(([l,ks])=>({l, u:val('us',ks), t:val('them',ks)})), 'Confronto con l\'avversario', `Ogni raggio: il più alto dei due arriva al bordo. Sotto ogni voce: ${esc(us)} · ${esc(opp)}.`, us, opp);
}
// radar con due squadre sovrapposte (rosso = The Rimineser, blu = avversario); data = [{l, u, t}], ogni raggio normalizzato sul più alto dei due
// opts.noVals: sotto la voce solo il nome, senza i due valori. opts.ticks: ogni asse ha la sua scala con i numeri sulle tacche (4 cerchi, valori interi): il bordo = 4 × passo, passo = max dei due / 4 arrotondato in su
function radar2(rows, title, sub, us, opp, opts={}){
  // opts.big: disegno più grande (viewBox più stretto = tutto più ingrandito sullo schermo), nomi delle voci centrati sopra/sotto la punta dell'asse
  const big = !!opts.big, W = big ? 296 : 340, H = big ? 330 : 270, cx = W/2, cy = big ? 165 : 140, R = big ? 112 : 88, n = rows.length;
  // opts.rot: grafico girato di mezzo spicchio (con 8 voci nessun asse resta orizzontale e i nomi lunghi entrano nello schermo)
  const A0 = -Math.PI/2 + (opts.rot ? Math.PI/n : 0);
  const pt = (i, r) => { const ang = A0 + i*2*Math.PI/n; return [cx + r*Math.cos(ang), cy + r*Math.sin(ang)]; };
  const nf = v => Number.isInteger(v) ? String(v) : v.toLocaleString('it-IT', {maximumFractionDigits:1});
  // opts.single: una serie sola (The Rimineser), tutte le voci sulla STESSA scala (bordo = il più alto di tutte), numeri della scala solo sul primo asse, niente legenda
  const single = !!opts.single, keys = single ? ['u'] : ['u','t'], M = Math.max(1, ...rows.map(d=>d.u));
  const data = rows.map(d=>{ const m = single ? M : Math.max(d.u, d.t, 1), dec = !Number.isInteger(d.u) || !Number.isInteger(d.t ?? 0);
    return {...d, m: !opts.ticks ? m : opts.edge ? (dec ? Math.ceil(m) : m) : 4*Math.ceil(m/4)}; });   // 4 tacche intere anche per le medie
  const nl = d => d.l.split('\n').length + (opts.noVals ? 0 : 1);   // righe del nome (+ riga del valore)   // 4 tacche intere anche per le medie
  // numeri della scala: mai sotto un pallino o una linea colorata. Per ogni numero si prova di lato all'asse (+, poi −, poi più lontano) e si tiene
  // il primo posto in cui il riquadro del testo non tocca nessun pallino; vengono disegnati sopra a tutto, con un bordo del colore di fondo.
  const labAt = i => { const [x,y] = pt(i, R+24),   // nomi delle voci staccati dal grafico
    up = y < cy - 1, top = Math.abs(x-cx) < 6, extra = up ? 15*(nl(data[i])-1) : 0;   // sopra il grafico: i nomi su più righe salgono, così non scendono sul disegno
    return [x, y - extra + (top ? (up ? -4 : 14) : (up ? -8 : 18))]; };
  const boxes = !(opts.ticks && big) ? [] : data.map((d,i)=>{ const [x,y] = labAt(i), ls = d.l.split('\n'), w = Math.max(...ls.map(l=>l.length))*13*0.58; return [x - w/2, y - 11, x + w/2, y + 3 + 15*(nl(d)-1)]; });   // riquadri dei nomi
  const segs = !opts.ticks ? [] : keys.flatMap(k=>data.map((d,i)=>{ const a = pt(i, R*d[k]/d.m), j = (i+1) % n, b = pt(j, R*data[j][k]/data[j].m); return [...a, ...b]; }));
  const dotR = big ? 5 : 4, fs = big ? 12 : 8.5, dotPts = !opts.ticks ? [] : data.flatMap((d,i)=>keys.map(k=>pt(i, R*d[k]/d.m)));
  const hits = (cx0, cy0, w, h) => dotPts.some(([px,py])=>{ const dx = Math.max(Math.abs(px-cx0) - w/2, 0), dy = Math.max(Math.abs(py-cy0) - h/2, 0); return dx*dx + dy*dy < (dotR+2.5)**2; })
    || boxes.some(([x1,y1,x2,y2])=>cx0 - w/2 - 1.5 < x2 && cx0 + w/2 + 1.5 > x1 && cy0 - h/2 - 1.5 < y2 && cy0 + h/2 + 1.5 > y1)   // pallini, nomi e numeri già messi
    || segs.some(([x1,y1,x2,y2])=>{ for (let k = 0; k <= 24; k++) { const px = x1 + (x2-x1)*k/24, py = y1 + (y2-y1)*k/24;   // linee colorate delle due squadre
        if (Math.abs(px-cx0) < w/2 + 2.5 && Math.abs(py-cy0) < h/2 + 2.5) return true; } return false; });
  const ticks = !opts.ticks ? '' : data.map((d,i)=>{ const ang = A0 + i*2*Math.PI/n, tx = -Math.sin(ang), ty = Math.cos(ang);
    return (single && i ? [] : opts.edge ? [4] : [1,2,3,4]).map(k=>{ const [x,y] = pt(i, R*k/4), txt = nf(d.m*k/4), w = txt.length*fs*0.6, h = fs*0.8;
      // centro del testo per ogni posto possibile: di lato all'asse, alla distanza giusta perché il testo non tocchi l'asse
      // rad = spostamento lungo l'asse (verso fuori +, verso il centro −), sempre di lato all'asse
      const rx = Math.cos(A0 + i*2*Math.PI/n), ry = Math.sin(A0 + i*2*Math.PI/n);
      const at = (sg, far, rad) => { const off = (big?9:5) + far; return [x + rad*rx + sg*tx*(off + w/2*Math.abs(tx)), y + rad*ry + sg*ty*(off + h/2*Math.abs(ty))]; };
      const cand = [0,4,8,12,16,20,25,30,36].flatMap(far=>[0,-6,6,-11,11].flatMap(rad=>[[1,far,rad],[-1,far,rad]])).map(c=>at(...c));
      const [mx,my] = cand.find(([px,py])=>!hits(px,py,w,h)) || cand[0]; boxes.push([mx - w/2, my - h/2, mx + w/2, my + h/2]);
      return `<text x="${mx.toFixed(1)}" y="${(my + h/2).toFixed(1)}" text-anchor="middle" class="sc-tick${big?' big':''}">${txt}</text>`; }).join(''); }).join('');
  const poly = key => data.map((d,i)=>pt(i, R*d[key]/d.m).map(v=>v.toFixed(1)).join(',')).join(' ');
  const grid = [0.25,0.5,0.75,1].map(f=>`<polygon points="${data.map((_,i)=>pt(i,R*f).map(v=>v.toFixed(1)).join(',')).join(' ')}" class="sc-grid"/>`).join('')
    + data.map((_,i)=>{ const [x,y]=pt(i,R); return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="sc-grid"/>`; }).join('');
  const lab = data.map((d,i)=>{ if (big) { const [x,y] = labAt(i);
      return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" class="sc-ax big">${d.l.split('\n').map((l,k)=>`<tspan x="${x.toFixed(1)}"${k?' dy="15"':''} font-weight="700">${l}</tspan>`).join('')}${opts.noVals?'':`<tspan x="${x.toFixed(1)}" dy="15" class="v">${single ? nf(d.u) : nf(d.u)+' · '+nf(d.t)}</tspan>`}</text>`; }
    const [x,y]=pt(i,R+22); const anc = Math.abs(x-cx)<6 ? 'middle' : x>cx ? 'start' : 'end';
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anc}" class="sc-ax"><tspan font-weight="700">${d.l}</tspan>${opts.noVals?'':`<tspan x="${x.toFixed(1)}" dy="13">${d.u} · ${d.t}</tspan>`}</text>`; }).join('');
  const dots = key => data.map((d,i)=>{ const [x,y]=pt(i, R*d[key]/d.m); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${big?5:4}" class="sc-dot ${key==='u'?'us':'them'}"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="14" fill="transparent" data-act="scTip" data-tip="${esc(d.l.replace('\n',' '))}: ${key==='u'?esc(us)+' '+d.u:esc(opp)+' '+d.t}"/>`; }).join('');
  // big: altezza del disegno tagliata sui nomi delle voci (niente spazio vuoto sopra e sotto); i nomi ai lati possono entrare nel margine della finestra
  const vb = !big ? `0 0 ${W} ${H}` : (()=>{ const ys = data.flatMap((d,i)=>{ const y = labAt(i)[1]; return [y - 12, y + 4 + 15*(nl(d)-1)]; });
    const y0 = Math.floor(Math.min(...ys, cy - R - 12)), y1 = Math.ceil(Math.max(...ys, cy + R + 12)); return `0 ${y0} ${W} ${y1 - y0}`; })();
  return `<figure class="sc-fig">${title||sub?`<figcaption><b>${title}</b><span class="mute">${sub}</span></figcaption>`:''}
    <svg viewBox="${vb}" role="img" aria-label="Radar: ${data.map(d=>`${d.l.replace('\n',' ')} ${single ? nf(d.u) : nf(d.u)+' a '+nf(d.t)}`).join(', ')}">${grid}
      ${single?'':`<polygon points="${poly('t')}" class="sc-area them"/>`}<polygon points="${poly('u')}" class="sc-area us"/>${single?'':dots('t')}${dots('u')}${ticks}${lab}</svg>
    ${single?'':`<div class="sc-legend"><span><i class="us"></i>${esc(us)}</span><span><i class="them"></i>${esc(opp)}</span></div>`}</figure>`;
}
// istogramma ogni 5 minuti, 1° e 2° tempo affiancati; series = [[classe, nome, fn(azioni del gruppo) -> numero]]
function scHist(A, title, sub, series, fmt){
  const bin = a => Math.floor(a.s/300);   // 0 = 0'-5'
  const nb = h => Math.max(5, ...A.filter(a=>a.h===h).map(a=>bin(a)+1));
  const groups = [1,2].flatMap(h=>Array.from({length:nb(h)}, (_,b)=>({h, b, acts:A.filter(a=>a.h===h && bin(a)===b)})));
  const vals = groups.map(g=>series.map(([, , f])=>f(g.acts)));
  const max = Math.max(1, ...vals.flat().filter(v=>v!=null));
  const W = 320, H = 170, L = 24, B = 22, T = 8, plotH = H-B-T, gw = (W-L-8)/groups.length, bw = Math.min(14, (gw-4)/series.length - 2);
  const ticks = fmt==='%' ? [0,50,100] : [0, Math.ceil(max/2), max].filter((v,i,a)=>a.indexOf(v)===i);
  const top = fmt==='%' ? 100 : max, y = v => T + plotH - plotH*v/top;
  let g = ticks.map(t=>`<line x1="${L}" x2="${W-4}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}" class="sc-grid"/><text x="${L-4}" y="${(y(t)+4).toFixed(1)}" text-anchor="end" class="sc-ax">${t}${fmt==='%'?'%':''}</text>`).join('');
  groups.forEach((gr, i)=>{ const x0 = L + i*gw + (gw - series.length*(bw+2))/2;
    if (i && groups[i-1].h !== gr.h) g += `<line x1="${(L+i*gw).toFixed(1)}" x2="${(L+i*gw).toFixed(1)}" y1="${T}" y2="${H-B}" class="sc-sep"/>`;
    series.forEach(([cls, name], j)=>{ const v = vals[i][j]; if (v==null) return; const x = x0 + j*(bw+2), h = Math.max(v ? 2 : 0, plotH*v/top);
      const tip = `${gr.h}° T ${gr.b*5+1}'-${gr.b*5+5}' · ${name}: ${v}${fmt==='%'?'%':''}`;
      g += h ? `<path d="M${x.toFixed(1)},${(T+plotH).toFixed(1)} V${(T+plotH-h+Math.min(4,h)).toFixed(1)} q0,-4 4,-4 H${(x+bw-4).toFixed(1)} q4,0 4,4 V${(T+plotH).toFixed(1)} Z" class="sc-bar ${cls}"/>` : '';
      g += `<rect x="${(x-2).toFixed(1)}" y="${T}" width="${(bw+4).toFixed(1)}" height="${plotH}" fill="transparent" data-act="scTip" data-tip="${esc(tip)}"/>`; });
    if (gr.b % (groups.length>12?2:1) === 0) g += `<text x="${(L + i*gw + gw/2).toFixed(1)}" y="${H-8}" text-anchor="middle" class="sc-ax">${gr.b*5+5}'</text>`; });
  const t1 = groups.filter(x=>x.h===1).length;
  g += `<text x="${(L + t1*gw/2).toFixed(1)}" y="${H-B+0}" dy="-${plotH+2}" text-anchor="middle" class="sc-ax" font-weight="700">1° tempo</text><text x="${(L + t1*gw + (groups.length-t1)*gw/2).toFixed(1)}" y="${H-B}" dy="-${plotH+2}" text-anchor="middle" class="sc-ax" font-weight="700">2° tempo</text>`;
  return `<figure class="sc-fig"><figcaption><b>${title}</b><span class="mute">${sub}</span></figcaption><svg viewBox="0 0 ${W} ${H+4}" role="img" aria-label="${esc(title)}">${g}</svg>
    ${series.length>1?`<div class="sc-legend">${series.map(([c,nm])=>`<span><i class="${c}"></i>${esc(nm)}</span>`).join('')}</div>`:''}</figure>`;
}
// radar solo della squadra: tutte percentuali 0-100% sulla stessa scala (il bordo = 100%)
function scRadarUs(A, us){
  const c = ks => A.filter(a=>a.t==='us' && ks.includes(a.k)).length;
  const pct = (a, b) => a+b ? Math.round(a/(a+b)*100) : null;
  const shots = c(SC_SHOTS), onT = c(['on_in','on_out','goal']), inBox = c(['on_in','off_in']), outBox = c(['on_out','off_out']);
  const axes = [
    ['Passaggi', pct(c(['pass_ok']), c(['pass_ko'])), `${c(['pass_ok'])}/${c(['pass_ok'])+c(['pass_ko'])} riusciti`],
    ['Cross', pct(c(['cross_ok']), c(['cross_ko'])), `${c(['cross_ok'])}/${c(['cross_ok'])+c(['cross_ko'])} riusciti`],
    ['In porta', shots ? Math.round(onT/shots*100) : null, `${onT}/${shots} tiri`],
    ['Gol / tiri', shots ? Math.round(c(['goal'])/shots*100) : null, `${c(['goal'])} gol su ${shots} tiri`],
    ['Da area', pct(inBox, outBox), `${inBox} da area, ${outBox} da fuori`],
    ['Recuperi', pct(c(['recov']), c(['lost'])), `${c(['recov'])} recuperati, ${c(['lost'])} persi`]];
  const W = 340, H = 270, cx = 170, cy = 140, R = 88, n = axes.length;
  const pt = (i, r) => { const ang = -Math.PI/2 + i*2*Math.PI/n; return [cx + r*Math.cos(ang), cy + r*Math.sin(ang)]; };
  const grid = [25,50,75,100].map(f=>`<polygon points="${axes.map((_,i)=>pt(i,R*f/100).map(v=>v.toFixed(1)).join(',')).join(' ')}" class="sc-grid"/>`).join('')
    + axes.map((_,i)=>{ const [x,y]=pt(i,R); return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="sc-grid"/>`; }).join('')
    + [50,100].map(f=>`<text x="${cx+3}" y="${(cy-R*f/100+10).toFixed(1)}" class="sc-ax">${f}%</text>`).join('');
  const poly = axes.map(([,v],i)=>pt(i, R*(v||0)/100).map(x=>x.toFixed(1)).join(',')).join(' ');
  const lab = axes.map(([l,v],i)=>{ const [x,y]=pt(i,R+22); const anc = Math.abs(x-cx)<6 ? 'middle' : x>cx ? 'start' : 'end';
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anc}" class="sc-ax"><tspan font-weight="700">${l}</tspan><tspan x="${x.toFixed(1)}" dy="13">${v==null?'–':v+'%'}</tspan></text>`; }).join('');
  const dots = axes.map(([l,v,det],i)=>{ const [x,y]=pt(i, R*(v||0)/100); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" class="sc-dot us"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="14" fill="transparent" data-act="scTip" data-tip="${esc(l)}: ${v==null?'nessun dato':v+'%'} (${esc(det)})"/>`; }).join('');
  return `<figure class="sc-fig"><figcaption><b>Statistiche di ${esc(us)}</b><span class="mute">Tutto in percentuale: più la forma è grande, meglio è. Il bordo è il 100%.</span></figcaption>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Radar ${esc(us)}: ${axes.map(([l,v])=>`${l} ${v==null?'nessun dato':v+'%'}`).join(', ')}">${grid}<polygon points="${poly}" class="sc-area us"/>${dots}${lab}</svg></figure>`;
}
function scCharts(A, us, opp){
  if (!A.some(a=>a.k!=='sub' && a.k!=='mod')) return '';
  const shots = t => xs => xs.filter(a=>a.t===t && SC_SHOTS.includes(a.k)).length;
  const passPct = xs => { const ok = xs.filter(a=>a.k==='pass_ok').length, ko = xs.filter(a=>a.k==='pass_ko').length; return ok+ko ? Math.round(ok/(ok+ko)*100) : null; };
  return `<section class="card"><span class="lab">GRAFICI</span>${scRadar(A, us, opp)}
    ${scHist(A, 'Tiri ogni 5 minuti', 'Gol compresi. Tocca una barra per il numero.', [['us', us, shots('us')], ['them', opp, shots('them')]])}
    ${scHist(A, `Passaggi riusciti ogni 5 minuti (${esc(us)})`, 'Percentuale sui passaggi segnati in quei 5 minuti; vuoto = nessun passaggio segnato.', [['us', 'Passaggi riusciti', passPct]], '%')}
    ${scRadarUs(A, us)}
    <p class="sc-tip mute" id="scTip" aria-live="polite">Tocca un punto o una barra per vedere il valore.</p></section>`;
}
// il cronometro si aggiorna da solo senza ridisegnare la pagina
setInterval(()=>{ const t = document.getElementById('lvTime'); if (t && t.dataset.s) t.textContent = mmss((+t.dataset.b||0) + Math.max(0, Math.floor((Date.now() - +t.dataset.s)/1000))); }, 500);
setInterval(()=>{ const el = document.getElementById('scTime'); if (el && S.scout) el.textContent = mmss(scSecs(S.scout)); }, 250);

/* ---------- disegno ---------- */
const TABS = [
  ['home','Bacheca','<path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"/>'],
  ['calendario','Calendario','<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'],
  ['campionato','Campionato','<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>'],
  ['archivio','Archivio','<path d="M4 4h16v5H4z"/><path d="M5 9v11h14V9"/><path d="M10 13h4"/>'],
  ['scouting','Scouting','<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6M12 2v3"/>']
];
function shell(){
  if ($('#app')) return;
  $('#root').innerHTML = `<header class="top"><img class="crestimg" src="icons/logo-256.png" alt="" width="46" height="46"><div class="grow"><h1>THE RIMINESER F.P.</h1><small id="who">Football Project · Calcio a 7</small><button id="modeBtn" class="modepill" data-act="mode" hidden></button></div>
  <div class="ibgrid"><button class="ib" data-act="go" data-t="impostazioni" aria-label="Impostazioni"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button><button class="ib" data-act="go" data-t="rosa" aria-label="Rosa della squadra"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.8c1.6.8 2.7 2.5 3 5.2"/></svg></button><button class="ib" data-act="go" data-t="live" aria-label="Diretta della partita"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19 5a10 10 0 0 1 0 14M5 19A10 10 0 0 1 5 5"/></svg></button></div></header>
  <main id="app"></main>
  <nav class="tabs" id="tabs">${TABS.map(([t,l,p])=>`<button data-act="go" data-t="${t}"><svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>${l}</button>`).join('')}</nav>`;
}
function vLogin(){
  const m = S.login;
  return `<div class="login"><img src="icons/logo-256.png" alt="Logo The Rimineser F.P." width="220" height="220"><h1>${m==='up'?'Entra in squadra':m==='reset'?'Recupera password':'Bentornato'}</h1>
  <button class="lvbtn" data-act="guestOn">Segui la partita in diretta<small>Senza registrazione</small></button>
  <form data-form="auth" novalidate>
    ${m==='up'?`<label>Nome e cognome<input name="nome" autocomplete="name" required></label><label>Entro in squadra come${catSel('giocatore', false)}</label>`:''}
    <label>Email<input type="email" name="email" autocomplete="email" required></label>
    ${m!=='reset'?`<label>Password<input type="password" name="pwd" autocomplete="${m==='up'?'new-password':'current-password'}" minlength="6" required></label>`:''}
    <p class="err" id="authErr" role="alert"></p>
    <button class="pri" type="submit">${m==='up'?'Registrati':m==='reset'?'Invia email di recupero':'Accedi'}</button>
  </form>
  ${m!=='reset'?`<div class="or"><span>oppure</span></div><button class="gbtn" data-act="google"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>Accedi con Google</button>`:''}
  ${m==='in'?'<button class="lnk" data-act="lmode" data-m="up">Prima volta? Registrati</button><button class="lnk" data-act="lmode" data-m="reset">Password dimenticata?</button>':'<button class="lnk" data-act="lmode" data-m="in">Ho già un account: accedi</button>'}</div>`;
}
function draw(){
  liveWatch((S.phase==='login' && S.guest) || (S.phase==='app' && S.tab==='live'));
  stWatch(S.phase==='app' && ['statistiche','archivio'].includes(S.tab) && canScout());   // anche in Archivio: link alle statistiche delle partite analizzate
  if (S.phase==='login' && S.guest) { $('#root').innerHTML = vGuest(); return; }
  if (S.phase==='login') { $('#root').innerHTML = vLogin(); return; }
  if (S.phase==='loading') { $('#root').innerHTML = `<div class="login"><img src="icons/logo-256.png" alt="Logo The Rimineser F.P." width="220" height="220"><p>Caricamento…</p></div>`; return; }
  if (S.phase==='setup') { $('#root').innerHTML = `<div class="login"><img src="icons/logo-256.png" alt="Logo The Rimineser F.P." width="220" height="220"><h1>Squadra da configurare</h1><p style="max-width:380px;text-align:center">L'app non ha ancora un amministratore. Se sei tu a gestire l'app, premi il pulsante: potrai approvare gli iscritti.</p><button class="pri" data-act="beCoach">Sono l'amministratore</button><button class="lnk" data-act="logout">Esci</button></div>`; return; }
  if (S.phase==='rejected') { $('#root').innerHTML = `<div class="login"><img src="icons/logo-256.png" alt="Logo The Rimineser F.P." width="220" height="220"><h1>Richiesta non accettata</h1><p style="max-width:380px;text-align:center">L'amministratore non ha accettato la tua iscrizione. Se pensi sia un errore, contatta la squadra.</p><button class="lnk" data-act="logout">Esci</button></div>`; return; }
  if (S.phase==='pending') { $('#root').innerHTML = `<div class="login"><img src="icons/logo-256.png" alt="Logo The Rimineser F.P." width="220" height="220"><h1>Richiesta inviata</h1><p style="max-width:380px;text-align:center">Ciao ${esc(S.authName)}! L'amministratore deve approvare il tuo ingresso in squadra. Appena lo fa, questa schermata si aggiorna da sola.</p><label style="width:100%;max-width:380px">Entro in squadra come<select data-ch="mycat">${CATS.filter(([k])=>!STAFFCATS.includes(k)).map(([k,,l])=>`<option value="${k}" ${((S.me||{}).cat||'giocatore')===k?'selected':''}>${l}</option>`).join('')}</select></label><button class="lnk" data-act="logout">Esci</button></div>`; return; }
  shell();
  const a = document.activeElement;
  if (a && $('#app').contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && a.type!=='checkbox') { S.pending = true; return; }
  S.pending = false;
  $('#who').textContent = asAdmin() ? 'Amministratore · Calcio a 7' : S.admin ? nameOf(gid())+' · Giocatore' : 'Football Project · Calcio a 7';
  const mb = $('#modeBtn'); if (mb) { mb.hidden = !S.admin; mb.textContent = asAdmin() ? '⇄ Passa a Giocatore' : '⇄ Passa ad Amministratore'; }
  document.querySelectorAll('#tabs button, .top .ib').forEach(b=>b.classList.toggle('on', b.dataset.t===S.tab));
  watchPresence(S.tab==='rosa');
  const scBtn = document.querySelector('#tabs [data-t=scouting]'); if (scBtn) scBtn.hidden = !canScout();
  if ((S.tab==='scouting' || S.tab==='statistiche') && !canScout()) S.tab = 'home';
  if (S.tab!=='scouting' && S.tab!=='formazione' && scSub) { scSub(); scSub = null; scSubEid = ''; S.scout = null; }
  let h = '';
  if (!['posts','events','players','rsvp','votes'].every(k=>S.loaded.has(k)) && !S.slow) h = `<div class="empty">Caricamento…</div>`;
  else {
    if (S.slow) h += `<div class="card" role="status" style="background:var(--maybg)">Connessione lenta o assente: i dati potrebbero non essere aggiornati.</div>`;
    h += ({home:vHome,presenze:vPresenze,formazione:vFormazione,calendario:vCalendario,campionato:vCampionato,archivio:vArchivio,rosa:vRosa,impostazioni:vImpostazioni,scouting:vScouting,live:vLive,statistiche:vStatistiche}[S.tab]||vHome)();
  }
  $('#app').innerHTML = h;
  notifAnswer();
}
// risposta arrivata dal tasto della notifica (Presente/Assente): la salva per chi risponde (profilo giocatore), poi mostra l'evento
function notifAnswer(){
  const n = S.fromNotif; if (!n || S.phase!=='app' || !['events','rsvp'].every(k=>S.loaded.has(k))) return;
  S.fromNotif = null; const e = S.events.find(x=>x.id===n.e);
  if (!e) return toast('Evento non trovato');
  if (n.v) { const id = actId();
    write(()=>setDoc(D('rsvp/'+id), {answers:{[n.e]: n.v}, roles:{[n.e]: deleteField()}}, {merge:true}));
    toast(`${n.v==='si'?'✅ Presente':'❌ Assente'} · ${evName(e)} ${fmtD(e)}`); }
  setTimeout(()=>{ const c = document.getElementById('ev-'+n.e); if (c) { c.scrollIntoView({block:'center'}); c.classList.add('flash'); setTimeout(()=>c.classList.remove('flash'), 1800); } }, 50);
}
document.addEventListener('focusout', ()=>setTimeout(()=>{ if (S.pending) draw(); }, 400));

/* ---------- finestre ---------- */
function openSheet(html){ $('#panel').innerHTML = html; $('#sheet').hidden = false; document.body.classList.add('sheet-open'); const f=$('#panel input,#panel textarea,#panel select'); f&&f.focus(); }
function closeSheet(){ $('#sheet').hidden = true; $('#panel').innerHTML = ''; document.body.classList.remove('sheet-open'); }
$('#sheet').addEventListener('click', e=>{ if (e.target.id==='sheet') closeSheet(); });
document.addEventListener('keydown', e=>{ if (e.key==='Escape' && !$('#sheet').hidden) closeSheet(); });
// tasto "Carica calendario UISP": si apre anche da tastiera
document.addEventListener('keydown', e=>{ const l = e.target.closest && e.target.closest('.lc-up'); if (l && (e.key==='Enter' || e.key===' ')) { e.preventDefault(); l.querySelector('input').click(); } });
const head = t => `<div class="row sp"><h2 id="shT">${t}</h2><button class="lnk" type="button" data-act="close">Chiudi</button></div>`;
function evForm(e){
  e = e || {type:'partita', home:true};
  openSheet(`${head(e.id?'Modifica evento':'Nuovo evento')}<form data-form="ev" data-id="${esc(e.id||'')}">
  <label>Tipo<select name="tipo"><option value="partita" ${e.type==='partita'?'selected':''}>Partita</option><option value="allenamento" ${e.type==='allenamento'?'selected':''}>Allenamento</option></select></label>
  <div class="slots"><label>Data<input type="date" name="data" required value="${esc(e.date||'')}"></label><label>Ora<input type="time" name="ora" required value="${esc(e.time||'')}"></label></div>
  <label>Ora di ritrovo (allenamenti e altri eventi)<input type="time" name="ritrovo" value="${esc(e.meet||'')}"></label>
  <p class="mute" style="margin:0;font-size:13px">Per le partite il ritrovo è sempre 45 minuti prima dell'inizio: si calcola da solo.</p>
  <label>Avversario (solo partite)<input name="avversario" value="${esc(e.opponent||'')}"></label>
  <label>Campo / luogo<input name="luogo" value="${esc(e.location||'')}"></label>
  <label>Note<textarea name="note" placeholder="Maglie, quota arbitro…">${esc(e.notes||'')}</textarea></label>
  <div class="slots"><label>Gol nostri<input type="number" min="0" name="noi" value="${esc(e.result?.us??'')}"></label><label>Gol avversari<input type="number" min="0" name="loro" value="${esc(e.result?.them??'')}"></label></div>
  <button class="pri" type="submit">Salva</button>${e.uisp?'<p class="mute" style="margin:0">Partita del campionato UISP: data, ora, campo e risultato si aggiornano da soli dai comunicati ufficiali.</p>':e.id&&!(luLocked(e)&&getLus(e).length)?`<button class="sec" type="button" data-act="delEv" data-id="${esc(e.id)}">Elimina evento</button>`:''}</form>`);
}

/* ---------- azioni ---------- */
async function setRsvp(id, eid, v){
  await write(()=>setDoc(D('rsvp/'+id), {answers:{[eid]: v ? v : deleteField()}}, {merge:true}));
}
function confirm2(b){ if (b.dataset.c) return true; b.dataset.c='1'; const t=b.textContent; b.textContent='Conferma?'; setTimeout(()=>{ if (b.isConnected){ delete b.dataset.c; b.textContent=t; } },3000); return false; }
const ACT = {
  go: d => { if (d.t==='statistiche' && !d.e) S.stEid = null;   // dal menu: elenco delle partite
    S.tab = d.t; history.replaceState(null,'','#'+d.t); draw(); scrollTo(0,0); },
  close: () => closeSheet(),
  lmode: d => { S.login = d.m; draw(); },
  guestOn: () => { S.guest = true; history.replaceState(null,'','#live'); draw(); scrollTo(0,0); },
  guestOff: () => { S.guest = false; history.replaceState(null,'','#'); draw(); scrollTo(0,0); },
  logout: async () => { await presenceOff(); S.guest = false; signOut(auth); },
  google: async () => { const err=$('#authErr'); if (err) err.textContent='';
    try { await signInWithPopup(auth, new GoogleAuthProvider()); }
    catch(e){ if (e.code==='auth/popup-closed-by-user' || e.code==='auth/cancelled-popup-request') return;
      if (err) err.textContent = e.code==='auth/popup-blocked' ? 'Il telefono ha bloccato la finestra di Google: riprova o usa email e password.' : 'Accesso con Google non riuscito qui: usa email e password.'; } },
  install: async () => { if (!installEvt) return; installEvt.prompt(); try { await installEvt.userChoice; } catch(_){} installEvt = null; draw(); },
  beCoach: () => write(()=>setDoc(D('config/team'), {coaches:[S.uid], instagram:'', createdAt:Date.now()}), 'Sei l\'amministratore della squadra!'),
  rsvp: d => { const id = actId(), wasDir = !!roleAt(id,d.e), v = ans(id,d.e)===d.v && !wasDir ? '' : d.v;   // i tasti normali = come giocatore
    write(()=>setDoc(D('rsvp/'+id), {answers:{[d.e]: v || deleteField()}, ...(wasDir ? {roles:{[d.e]: deleteField()}} : {})}, {merge:true})); },
  mode: () => { mode = asAdmin() ? 'player' : 'admin'; try { localStorage.setItem('rim-mode', mode); } catch(_) {} draw(); toast(asAdmin() ? 'Modalità Amministratore' : 'Modalità Giocatore'); },
  asDir: d => { const on = ans(actId(),d.e)==='si' && roleAt(actId(),d.e)==='dirigente';
    write(()=>setDoc(D('rsvp/'+actId()), on ? {answers:{[d.e]: deleteField()}, roles:{[d.e]: deleteField()}} : {answers:{[d.e]:'si'}, roles:{[d.e]:'dirigente'}}, {merge:true})); },
  scAdd: d => { const x = S.scout; if (!scMine(x)) return toast('Un\'altra persona sta facendo lo scouting di questa partita.'); const a = {id:Math.random().toString(36).slice(2,9), k:d.k, t:d.t, s:scSecs(x), h:x.half, ts:Date.now()};
    x.acts.push(a); write(()=>setDoc(D('scout/'+x.eid), {acts: arrayUnion(a), updatedAt: Date.now()}, {merge:true}));
    if (navigator.vibrate) navigator.vibrate(30); draw();
    if (d.t==='us' && SC_WHO.includes(d.k)) scAsk(x.acts.length-1, 'p'); else toast(`${d.t==='us'?TEAM():'Avversari'}: ${SC_LAB[d.k]}`); },
  scPick: async d => { const x = S.scout, a = x.acts[+d.i]; closeSheet(); if (!a) return;
    let id = a.id;
    if (d.id) { const b = {...a, [d.f]: d.id}; x.acts[+d.i] = b; draw();
      await write(()=>updateDoc(D('scout/'+x.eid), {acts: arrayRemove(a)})); await write(()=>updateDoc(D('scout/'+x.eid), {acts: arrayUnion(b)})); id = b.id; }
    if (d.f==='p' && a.k==='goal') scAskHow(x.acts.findIndex(z=>z.id===id)); },
  vsStats: d => vsStatsSheet(d.e),
  stOpen: d => { S.stEid = d.e; draw(); scrollTo(0,0); },
  stGo: d => { S.stEid = d.e; ACT.go({t:'statistiche', e:d.e}); },
  stBack: () => { S.stEid = null; draw(); scrollTo(0,0); },
  stDl: d => { if (!S.scoutAll || !S.scoutAll[d.e]) return;
    if (d.f==='csv') stSave(stFile(d.e)+'.csv', stCsv(d.e), 'text/csv;charset=utf-8');
    else stSave(stFile(d.e)+'.json', JSON.stringify(stJson(d.e), null, 1), 'application/json');
    toast('File scaricato'); },
  stDlAll: () => { const all = stMatches().map(({eid})=>stJson(eid)); stSave(`scouting-tutte-le-partite-${new Date().toISOString().slice(0,10)}.json`, JSON.stringify(all, null, 1), 'application/json'); toast(`Scaricate ${all.length} partite`); },
  scSum: d => { S.scSumH = +d.h; draw(); },
  scTip: d => { const el = document.getElementById('scTip'); if (el) el.textContent = d.tip; },
  scEditLu: d => { if (!scMine(S.scout) && !canLineup()) return; S.fe = d.e; S.draft = null; S.tab = 'formazione'; history.replaceState(null,'','#formazione'); draw(); scrollTo(0,0); },
  scSubStart: () => { if (scMine(S.scout)) scSubSheet('out'); },
  scSubPick: async d => { const x = S.scout; if (!scMine(x)) return closeSheet();
    if (d.step==='out') return scSubSheet('in', d.id);
    closeSheet(); const e = S.events.find(v=>v.id===x.eid), li = scLiveIdx(e); if (li < 0 || luLocked(e)) return;
    const L = JSON.parse(JSON.stringify(getLus(e)[li])), out = d.out, inn = d.id, k = (L.slots||[]).indexOf(out); if (k < 0) return;
    L.slots[k] = inn; L.bench = [...(L.bench||[]).filter(id=>id!==inn), out];
    if (await scSaveLu(e, li, L, {k:'sub', o:out, p:inn})) toast(`🔁 Esce ${short(nameOf(out))}, entra ${short(nameOf(inn))}`); },
  scModStart: () => { if (scMine(S.scout)) scModSheet(); },
  scModPick: async d => { const x = S.scout; closeSheet(); if (!scMine(x)) return; const e = S.events.find(v=>v.id===x.eid), li = scLiveIdx(e); if (li < 0 || luLocked(e)) return;
    const old = getLus(e)[li], L = {...old, module:d.m}; if (await scSaveLu(e, li, L, {k:'mod', m:d.m, pm:old.module||''})) toast('Modulo '+d.m); },
  scHow: async d => { const x = S.scout, i = +d.i, a = x.acts[i]; closeSheet(); if (!a || !d.v) return;
    const b = {...a, g: d.v}; x.acts[i] = b; draw();
    await write(()=>updateDoc(D('scout/'+x.eid), {acts: arrayRemove(a)})); await write(()=>updateDoc(D('scout/'+x.eid), {acts: arrayUnion(b)}));
    if (d.v==='assist') scAsk(x.acts.findIndex(z=>z.id===b.id), 'a'); },
  scUndo: () => { const x = S.scout; if (!scMine(x)) return; const j = x.acts.findLastIndex(z=>z.k!=='xi'), a = j >= 0 ? x.acts.splice(j, 1)[0] : null; draw(); if (!a) return;   // la formazione di partenza (xi) non si annulla
    // annullare una sostituzione o un cambio di modulo rimette a posto anche la formazione
    if (a.k==='sub' || a.k==='mod') { const e = S.events.find(v=>v.id===x.eid), li = scLiveIdx(e);
      if (li >= 0 && !luLocked(e)) { const L = JSON.parse(JSON.stringify(getLus(e)[li]));
        if (a.k==='sub') { const k = (L.slots||[]).indexOf(a.p); if (k >= 0) { L.slots[k] = a.o; L.bench = [...(L.bench||[]).filter(id=>id!==a.o), a.p]; } }
        else if (a.pm) L.module = a.pm;
        write(()=>setDoc(D('events/'+e.id), {lineups:getLus(e).map((l,i)=>i===li?L:l), lockAt:lockAtFor(e)}, {merge:true})); } }
    write(()=>updateDoc(D('scout/'+x.eid), {acts: arrayRemove(a)})); toast('Annullato: '+SC_LAB[a.k]); },
  scClock: () => { const x = S.scout; if (!scMine(x)) return; if (!x.start && x.half===1) scEnsureXi(x, S.events.find(v=>v.id===x.eid)); if (x.start) { x.base = scSecs(x); x.start = null; } else x.start = Date.now(); scWrite(x.eid, {base:x.base, start:x.start, half:x.half}); draw(); },
  scHalf: () => { const x = S.scout; if (!scMine(x)) return; if (x.half===1) scEnd(x, 1); x.half = x.half===1 ? 2 : 1; x.base = 0; x.start = null; scWrite(x.eid, {base:0, start:null, half:x.half}); draw(); },
  scFine: (d,b) => { const x = S.scout; if (!scMine(x) || !confirm2(b)) return; scEnd(x, 2); if (x.start) { x.base = scSecs(x); x.start = null; scWrite(x.eid, {base:x.base, start:null}); } draw(); toast('🏁 Fine partita: minuti giocati salvati'); },
  scClockReset: (d,b) => { const x = S.scout; if (!scMine(x) || !confirm2(b)) return; x.base = 0; x.start = null; scWrite(x.eid, {base:0, start:null}); draw(); toast('Cronometro azzerato'); },
  scTake: async () => { const x = S.scout; try { await setDoc(D('scout/'+x.eid), {lock: scLockBody(), updatedAt: Date.now()}, {merge:true}); toast('Ora stai facendo tu lo scouting'); }
    catch(_) { toast('Qualcun altro ha appena iniziato lo scouting.'); } },
  scLeave: async (d,b) => { const x = S.scout; if (!scMine(x)) return; if (!confirm2(b)) return;
    await write(()=>updateDoc(D('scout/'+x.eid), {lock: deleteField(), updatedAt: Date.now()})); toast('Hai lasciato lo scouting: ora può farlo qualcun altro'); },
  scReset: (d,b) => { if (!confirm2(b)) return; const x = S.scout; if (!scMine(x)) return; Object.assign(x, {acts:[], half:1, base:0, start:null}); write(()=>setDoc(D('scout/'+x.eid), {acts:[], half:1, base:0, start:null, lock:scLockBody(), updatedAt:Date.now()})); draw(); },
  cyc: d => { const o=['','si','forse','no']; setRsvp(d.id, d.e, o[(o.indexOf(ans(d.id,d.e))+1)%4]); },
  vote: d => { const i=+d.i, same=(S.votes[S.uid]?.answers||{})[d.p]===i; write(()=>setDoc(D('votes/'+S.uid), {answers:{[d.p]: same ? deleteField() : i}}, {merge:true})); },
  remind: d => { const e=S.events.find(x=>x.id===d.e); if (!e) return; const miss=squad().filter(id=>!ans(id,e.id)).map(nameOf);
    const t = `⚽ The Rimineser F.P. – ${evName(e)}, ${fmtD(e)}${meetOf(e)?', ritrovo ore '+meetOf(e):''}, inizio ore ${e.time||''}.\nRispondete al sondaggio presenze sull'app: ${location.origin+location.pathname}${miss.length?'\nMancano: '+miss.join(', '):''}`;
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(()=>toast('Promemoria copiato: incollalo nel gruppo.'), ()=>openSheet(head('Promemoria')+`<textarea readonly>${esc(t)}</textarea>`)); },
  newPost: () => openSheet(`${head('Nuova comunicazione')}<form data-form="post"><label>Messaggio<textarea name="testo" required placeholder="Scrivi alla squadra…"></textarea></label>
    <label class="ck"><input type="checkbox" name="imp">Segna come importante</label>
    <label>Sondaggio (facoltativo): una opzione per riga<textarea name="opzioni" placeholder="Pizza venerdì&#10;Pizza sabato&#10;Non vengo"></textarea></label>
    <button class="pri" type="submit">Pubblica</button></form>`),
  delPost: (d,b) => { if (confirm2(b)) write(()=>deleteDoc(D('posts/'+d.id)), 'Comunicazione eliminata'); },
  newEv: () => evForm(),
  editEv: d => evForm(S.events.find(e=>e.id===d.id)),
  delEv: async (d,b) => { if (confirm2(b) && await write(()=>deleteDoc(D('events/'+d.id)), 'Evento eliminato')) closeSheet(); },
  mod: d => { S.draft.items[S.draft.idx].module = d.m; S.draft.dirty = true; draw(); },
  pushOn: () => enablePush(),
  pushTest: () => { notifyTeam('test', '🔔 Prova notifiche', 'Se leggi questo messaggio, le notifiche funzionano!', '#home'); toast('Notifica di prova inviata'); },
  pushRemind: d => { const e=S.events.find(x=>x.id===d.e); if (!e) return; notifyTeam('remind', `⏰ ${evName(e)} · ${fmtD(e)}${meetOf(e)?' · ritrovo '+meetOf(e):''} · inizio ${e.time||''}`, 'Non hai ancora risposto alle presenze: ci sei?', '#presenze', {eventId:e.id}); toast('Promemoria inviato a chi non ha risposto'); },
  ltab: d => { S.ltab = d.k; draw(); },
  lround: d => { S.lround = +d.n; draw(); },
  luSel: d => { S.draft.idx = +d.i; draw(); },
  luAdd: () => { const Dr=S.draft, cur=Dr.items[Dr.idx]; Dr.dirty = true; Dr.items.push({...JSON.parse(JSON.stringify(cur)), name:'Formazione '+(Dr.items.length+1), published:false}); Dr.idx = Dr.items.length-1; draw(); toast('Nuova formazione creata partendo da quella aperta.'); },
  luDel: async (d,b) => { if (!confirm2(b)) return; const Dr=S.draft, e=S.events.find(x=>x.id===Dr.eid);
    if (!canEditLu(e)) { toast('Non puoi più modificare questa formazione.'); draw(); return; }
    Dr.items.splice(Dr.idx,1); if (!Dr.items.length) Dr.items.push(blankLu(1)); Dr.idx=0;
    await write(()=>setDoc(D('events/'+Dr.eid), {lineups:Dr.items, lockAt:lockAtFor(e)}, {merge:true}), 'Formazione eliminata'); Dr.dirty = false; Dr.src = JSON.stringify(Dr.items); draw(); },
  who: d => { const e=S.events.find(x=>x.id===d.e); if (!e) return; openSheet(`${head('Presenti')}<p class="mute" style="margin:0">${esc(evName(e))} · ${esc(fmtD(e))} · ${esc(timesTxt(e))}</p>${attendees(e,false)}`); },
  editP: d => { const p=S.players[d.id]||{}; openSheet(`${head('Modifica')}<form data-form="editp" data-id="${esc(d.id)}"><label>Nome<input name="nome" required value="${esc(p.name||'')}"></label><label>Categoria${catSel(p.cat)}</label><p class="mute" style="margin:0">Mister, Preparatore atletico, Social media manager: possono pubblicare comunicazioni. Capitano: comunicazioni e formazioni.</p><label>Numero di maglia<input type="number" min="1" max="99" name="numero" value="${esc(p.number||'')}"></label><button class="pri" type="submit">Salva</button><button class="sec" type="button" data-act="delP" data-id="${esc(d.id)}">Rimuovi dalla rosa</button></form>`); },
  copyLu: () => { const src = past().concat(upcoming()).find(e=>e.type==='partita' && e.id!==S.draft.eid && getLus(e).length); if (!src) return toast('Nessuna formazione precedente da copiare.');
    const l = getLus(src).find(x=>x.published) || getLus(src)[0], cur = S.draft.items[S.draft.idx]; S.draft.dirty = true;
    Object.assign(cur, {module:l.module, slots:[...(l.slots||[])].concat(Array(7).fill('')).slice(0,7), bench:[...(l.bench||[])], tactic:l.tactic||''}); draw(); toast('Copiata da '+evName(src)+' ('+fmtD(src)+')'); },
  saveLu: async d => { const Dr=S.draft, pub=d.p==='1', e=S.events.find(x=>x.id===Dr.eid); if (!e) return;
    if (!canEditLu(e)) { toast(luLocked(e) ? 'Sono passate 5 ore dall\'inizio: le formazioni non si possono più modificare.' : 'Non puoi modificare questa formazione.'); draw(); return; }
    const L = Dr.items[Dr.idx], was = L.published; L.bench = L.bench.filter(id=>!L.slots.includes(id)); L.published = pub;
    if (await write(()=>setDoc(D('events/'+e.id), {lineups:Dr.items, lockAt:lockAtFor(e)}, {merge:true}), pub?(was?'Formazione aggiornata':'Formazione pubblicata'):(was?'Formazione nascosta ai giocatori':'Bozza salvata'))) {
      // niente notifica né comunicazione "Formazione pubblicata": la formazione si usa solo nello Scouting (scelta dell'amministratore)
      Dr.dirty = false; Dr.src = JSON.stringify(Dr.items); draw(); } else L.published = was; },
  me: () => { const p=S.players[actId()]||{}; openSheet(`${head('Il mio profilo')}<form data-form="me"><label>Nome e cognome<input name="nome" required value="${esc(p.name||S.authName)}"></label><label>Numero di maglia<input type="number" min="1" max="99" name="numero" value="${esc(p.number||'')}"></label><label>Categoria${catSel(p.cat||'giocatore')}</label><button class="pri" type="submit">Salva</button></form>`); },
  addP: () => openSheet(`${head('Aggiungi giocatore')}<p class="mute" style="margin:0">Per chi non usa l'app: potrai segnare tu le sue presenze.</p><form data-form="addp"><label>Nome e cognome<input name="nome" required></label><label>Categoria${catSel('giocatore')}</label><label>Numero di maglia<input type="number" min="1" max="99" name="numero"></label><button class="pri" type="submit">Aggiungi</button></form>`),
  okP: d => write(()=>updateDoc(D('players/'+d.id), {approved:true, rejected:false}), 'Giocatore approvato'),
  rejP: (d,b) => { if (confirm2(b)) write(()=>updateDoc(D('players/'+d.id), {rejected:true}), 'Richiesta rifiutata'); },
  delP: async (d,b) => { if (confirm2(b) && await write(()=>deleteDoc(D('players/'+d.id)), 'Rimosso dalla rosa')) closeSheet(); }
};
const AUTH_ERR = { 'auth/invalid-credential':'Email o password non corretti.', 'auth/wrong-password':'Email o password non corretti.', 'auth/user-not-found':'Email o password non corretti.',
  'auth/email-already-in-use':'Questa email è già registrata: accedi.', 'auth/weak-password':'La password deve avere almeno 6 caratteri.', 'auth/invalid-email':'Email non valida.',
  'auth/missing-password':'Inserisci la password.', 'auth/too-many-requests':'Troppi tentativi: riprova tra qualche minuto.', 'auth/network-request-failed':'Nessuna connessione a internet.' };
const FORMS = {
  auth: async f => { const err=$('#authErr'), email=val(f,'email'), pwd=f.elements.pwd?.value||''; err.textContent='';
    try {
      if (S.login==='reset') { await sendPasswordResetEmail(auth, email); err.textContent='Ti abbiamo mandato un\'email per scegliere una nuova password.'; return; }
      if (S.login==='up') { const nome=val(f,'nome'); if (!nome) { err.textContent='Scrivi il tuo nome.'; return; }
        regName = nome; regCat = f.elements.cat?.value || 'giocatore'; const c = await createUserWithEmailAndPassword(auth, email, pwd); await updateProfile(c.user, {displayName:nome}); }
      else await signInWithEmailAndPassword(auth, email, pwd);
    } catch(e){ err.textContent = AUTH_ERR[e.code] || 'Qualcosa è andato storto, riprova.'; } },
  post: async f => { const opts=val(f,'opzioni').split('\n').map(s=>s.trim()).filter(Boolean).slice(0,10);
    const data={text:val(f,'testo'), important:f.elements.imp.checked, createdAt:Date.now(), author:asAdmin()?S.uid:actId()}; if (opts.length>1) data.options=opts;
    if (data.text && await write(()=>addDoc(C('posts'), data), 'Pubblicato')) { closeSheet(); notifyTeam(data.options?'poll':'post', data.options?'📊 Nuovo sondaggio':'📣 Nuova comunicazione', data.text, '#home'); } },
  ev: async f => { const id=f.dataset.id, old=S.events.find(e=>e.id===id)||{}, noi=val(f,'noi'), loro=val(f,'loro');
    const data={type:val(f,'tipo'), date:val(f,'data'), time:val(f,'ora'), meet:val(f,'tipo')==='partita' ? '' : val(f,'ritrovo'), opponent:val(f,'avversario'), location:val(f,'luogo'), home:old.home!==false, notes:val(f,'note'),
      result: noi!=='' && loro!=='' ? {us:+noi, them:+loro} : null};
    if (!data.date) return toast('Inserisci la data.');
    if (old.lineup) data.lineup = old.lineup; if (old.lineups) data.lineups = old.lineups;
    // se la partita viene spostata prima che inizi, il blocco delle formazioni segue il nuovo orario
    if (old.lockAt && !luLocked(old) && canLineup() && data.type==='partita') data.lockAt = lockAtFor(data);
    const ref = id ? D('events/'+id) : doc(C('events'));
    if (await write(()=>setDoc(ref, data, {merge:true}), 'Evento salvato')) { closeSheet();
      // evento NUOVO: notifica a tutti gli iscritti (non a chi l'ha creato); si spegne da Impostazioni → "Nuovi eventi"
      if (!id) { const e = {...data, id:ref.id}; notifyTeam('event', `📅 ${data.type==='partita' ? 'Nuova partita' : data.type==='allenamento' ? 'Nuovo allenamento' : 'Nuovo evento'}`,
        `${evName(e)} · ${fmtD(e)}${meetOf(e)?' · ritrovo '+meetOf(e):''}${data.time?' · inizio '+data.time:''}${data.location?' · '+data.location:''}`, '#calendario', {eventId:ref.id, by:S.uid}); } } },
  me: async f => { if (S.admin && /amministratore/i.test(val(f,'nome'))) return toast('Come giocatore usa il tuo nome, non "Amministratore".');
    const data={name:val(f,'nome'), number:val(f,'numero'), cat:val(f,'cat')||'giocatore'}; if (!data.name) return;
    const ok = S.admin ? await write(()=>setDoc(D('players/'+gid()), {...data, approved:true, owner:S.uid}, {merge:true}), 'Profilo giocatore salvato')
                       : await write(()=>updateDoc(D('players/'+S.uid), data), 'Profilo salvato');
    if (ok) { closeSheet(); if (auth.currentUser) updateProfile(auth.currentUser, {displayName:data.name}).catch(()=>{}); } },
  editp: async f => { const data={name:val(f,'nome'), cat:val(f,'cat'), number:val(f,'numero')}; if (data.name && await write(()=>updateDoc(D('players/'+f.dataset.id), data), 'Salvato')) closeSheet(); },
  addp: async f => { const data={name:val(f,'nome'), number:val(f,'numero'), cat:val(f,'cat')||'giocatore', approved:true, manual:true};
    if (data.name && await write(()=>setDoc(D('players/m_'+Date.now().toString(36)), data), 'Giocatore aggiunto')) closeSheet(); },
  team: async f => {
    if (await write(()=>updateDoc(D('config/team'), {instagram:val(f,'ig').replace(/^@/,'')}), 'Salvato')) closeSheet(); }
};
document.addEventListener('click', e=>{ const b=e.target.closest('[data-act]'); if (b && ACT[b.dataset.act]) { e.preventDefault(); ACT[b.dataset.act](b.dataset, b); } });
document.addEventListener('submit', e=>{ const f=e.target; if (f.dataset.form && FORMS[f.dataset.form]) { e.preventDefault(); FORMS[f.dataset.form](f); } });
document.addEventListener('change', e=>{ const t=e.target, c=t.dataset.ch; if (!c) return;
  if (c==='fe') { S.fe=t.value; S.draft=null; t.blur(); draw(); }
  if (c==='steam') { S.steam = t.value; t.blur(); draw(); return; }
  if (c==='mycat') { write(()=>updateDoc(D('players/'+S.uid), {cat:t.value}), 'Salvato'); return; }
  if (c==='calfile') { uploadCalendar(t.files && t.files[0]); t.value = ''; return; }
  if (c==='scev') { S.scoutEid = t.value; S.scout = null; t.blur(); draw(); return; }   // scWatch cambia abbonamento
  if (c==='dark') { setDark(t.checked); return; }
  if (c==='pref') { const prefs={...allPrefs((S.myTok||{}).prefs), [t.value]: t.checked}; write(()=>setDoc(D('tokens/'+S.uid), {prefs}, {merge:true})); return; }
  const L = S.draft && S.draft.items[S.draft.idx];
  if ((c==='slot' || c==='bench') && S.draft) S.draft.dirty = true;
  if (c==='slot') { const i=+t.dataset.i; L.slots=L.slots.map((x,j)=>j!==i&&x===t.value&&t.value?'':x); L.slots[i]=t.value; L.bench=L.bench.filter(x=>x!==t.value); t.blur(); draw(); }
  if (c==='bench') L.bench = t.checked ? [...L.bench, t.value] : L.bench.filter(x=>x!==t.value);
});
document.addEventListener('input', e=>{ const k=e.target.dataset.in, L=S.draft&&S.draft.items[S.draft.idx]; if (!L) return; if (k==='tac') L.tactic = e.target.value; if (k==='luname') L.name = e.target.value; if (k==='tac'||k==='luname') S.draft.dirty = true; });
addEventListener('beforeinstallprompt', e=>{ e.preventDefault(); installEvt = e; if (S.phase==='app') draw(); });
const fromHash = () => { const h=location.hash.slice(1);
  // dalla notifica di un nuovo evento: #r=<evento>&v=si|no (tasto) oppure #ev=<evento> (tocco sul testo)
  if (/^(r|ev)=/.test(h)) { const q = new URLSearchParams(h); S.fromNotif = {e:q.get('r')||q.get('ev'), v:['si','no'].includes(q.get('v'))?q.get('v'):''}; S.tab = 'presenze'; history.replaceState(null,'','#presenze'); if (S.phase==='app') draw(); return; } if (h==='live' && S.phase!=='app') { S.guest = true; draw(); }   // link #live: diretta anche senza account
  if (['home','presenze','formazione','calendario','campionato','archivio','rosa','impostazioni','scouting','live','statistiche'].includes(h)) { S.tab=h; if (S.phase==='app') draw(); } };
addEventListener('hashchange', fromHash); fromHash();
