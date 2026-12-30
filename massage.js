import {
  getState, start, pause, resume, stop as stopTimer, warn, extend, special, deposit,
  totals, BASE_WON, EXTRA_WON, createBackup, previewBackup, applyBackup
} from './massage-core.js';

const $ = id => document.getElementById(id);
const money = n => n.toLocaleString('ko-KR')+'원';
const records = n => n.toLocaleString('ko-KR')+'건';
const two = n => String(n).padStart(2,'0');
const stamp = d => [d.getFullYear(), two(d.getMonth()+1), two(d.getDate())].join('-');
const today = () => stamp(new Date());
const dateText = day => new Date(day+'T12:00:00').toLocaleDateString('ko-KR',{year:'numeric',month:'long',day:'numeric'});
const names = {base:'기본 발마사지', extension:'5분 연장', special:'스페셜 서비스', deposit:'입금 차감'};
const dialog=document.querySelector('dialog'), form=dialog.querySelector('form');
const {amount,date}=form.elements;
let state,selected=today(),kind,toastId,wakeLock,requesting=false;
let lastClock='',lastDay=today(),activeSpeech;

function toast(s) {
  clearTimeout(toastId);
  $('toast').textContent=s;
  toastId=setTimeout(()=>$('toast').textContent='',2600);
}
function showError(e) {
  if(dialog.open) $('feedback').textContent=e.message;
  else {
    $('error').hidden=false;
    $('error').textContent=e.message;
  }
}
function attempt(f) {
  try { f(); }
  catch(e) { showError(e); }
}
const warning='30초 후에 종료됩니다';
function announce(prime=false) {
  const fail=()=>{if(!prime) toast('한국어 음성과 기기 소리 설정을 확인해 주세요.');};
  try {
    const synth=window.speechSynthesis;
    if(!synth) return fail();
    synth.cancel();
    const utterance=new SpeechSynthesisUtterance(prime?' ':warning);
    const voice=synth.getVoices().find(v=>v.localService&&/^ko\b/i.test(v.lang));
    if(voice) utterance.voice=voice;
    utterance.lang='ko-KR';
    utterance.volume=prime?0:1;
    utterance.onerror=event=>{if(!['canceled','interrupted'].includes(event.error)) fail();};
    activeSpeech=utterance;
    synth.speak(activeSpeech);
  } catch {fail();}
}
$('voice').onclick=()=>announce();

function running() {
  const s=state?.session;
  return s?.endsAt>Date.now() && s.pausedAt==null && s.stoppedAt==null;
}
async function manageScreen(){
  if(!running()||document.hidden){
    const old=wakeLock;
    wakeLock=null;
    if(old) await old.release().catch(()=>{});
    return;
  }
  if(!navigator.wakeLock || wakeLock || requesting) return;
  requesting=true;
  try {
    const lock=await navigator.wakeLock.request('screen');
    if(!running()||document.hidden) { await lock.release(); return; }
    wakeLock=lock;
    lock.addEventListener('release',()=>{if(wakeLock===lock) wakeLock=null;});
  } catch { /* Screen wake locks are optional and require a visible document. */ }
  finally { requesting=false; }
}

function tick() {
  if(!state) return;
  if(today()!==lastDay){
    if(selected===lastDay) selected=today();
    lastDay=today();
    ledger();
  }
  const s=state.session;
  const stopped=s?.stoppedAt!=null;
  const paused=!stopped&&s?.pausedAt!=null;
  const ms=!s ? 1200000 : stopped ? 0 : Math.max(0,s.endsAt-(s.pausedAt??Date.now()));
  const seconds=Math.ceil(ms/1000);
  const active=!!s&&ms>0,urgent=active&&!paused&&ms<=30000;
  const key=[seconds,s?.id,s?.extensions,paused,stopped].join('/');
  if(key===lastClock) return;
  lastClock=key;
  const remaining=two(Math.floor(seconds/60))+':'+two(seconds%60);
  $('time').textContent=remaining;
  $('time').style.fontSize=seconds>=60000?'clamp(33px,11vw,54px)':seconds>=6000?'clamp(44px,14vw,62px)':'';
  $('start').hidden=active;
  $('extend').hidden=!active;
  $('ongoing').hidden=!active;
  $('ongoing').textContent=(paused?'일시정지 ':'남은 시간 ')+remaining;
  $('extend').disabled=paused;
  $('timerControls').hidden=!active;
  $('timing').hidden=active;
  $('pause').hidden=paused;
  $('resume').hidden=!paused;
  $('clock').classList.toggle('paused',paused);
  if($('stopDialog').open&&(!active||$('stopDialog').dataset.session!==s.id)) $('stopDialog').close();
  $('start').querySelector('span').textContent=s?'다시 시작 · '+money(BASE_WON):'시작';
  $('progress').style.width=(s?Math.min(100,100*ms/(s.endsAt-s.startedAt-(s.pausedMs??0))):100)+'%';
  const count=s?.extensions??0;
  $('count').textContent='연장 '+count+'회';
  $('clock').classList.toggle('urgent',urgent);
  $('status').textContent=!s?'기본 20분 · '+money(BASE_WON):stopped?'마사지 정지':paused?'일시정지 중':!active?'마사지 종료':urgent?'곧 종료돼요':'마사지 중';
  $('timing').textContent=!s?'5분 연장할 때마다 500원씩 적립돼요.':
    stopped?'정지 전 적립금은 그대로 유지돼요.':'총 '+(20+5*count)+'분 동안 함께했어요.';
  if(urgent&&!s.warned) {
    if(warn()) {
      announce();
      toast(warning);
    }
    s.warned=true;
  }
  if(!active&&wakeLock) manageScreen();
}

function ledger() {
  const overall=totals(state.transactions);
  $('balance').textContent=$('remaining').textContent=money(overall.balance);
  $('totalEarned').textContent=money(overall.earned);
  $('totalPaid').textContent=money(overall.paid);
  $('backupCount').textContent=records(state.transactions.length);
  $('backupBalance').textContent=money(overall.balance);
  $('exportBackup').disabled=!state.transactions.length;
  $('backupHint').hidden=!state.transactions.length;
  $('emptyHint').hidden=!!state.transactions.length;
  $('chosen').value=selected;
  $('dayLabel').textContent=dateText(selected);
  const list=state.transactions.filter(t=>stamp(new Date(t.at))===selected).reverse().sort((a,b)=>b.at-a.at);
  const day=totals(list);
  $('daily').innerHTML='<div class="daySum"><span>적립 <b>'+money(day.earned)+'</b></span><span>입금 <b>'+money(day.paid)+'</b></span></div>'+
    (list.length?list.map(t=>{
      const d=new Date(t.at),minus=t.type==='deposit';
      return '<div class="tx"><time>'+two(d.getHours())+':'+two(d.getMinutes())+'</time><span>'+names[t.type]+'</span><strong class="'+t.type+'">'+(minus?'-':'+')+money(t.amount)+'</strong></div>';
    }).join(''):'<p class="blank">이날은 거래내역이 없습니다</p>');
}
function refresh(next=getState()) {
  state=next;
  // 이전 버전에서 시작된 무료 회차에는 기본 적립 내역이 없다.
  const charges=state.transactions.filter(t=>t.sessionId===state.session?.id &&
    (t.type==='base'||t.type==='extension'));
  $('earned').textContent='이번 회차 적립 '+money(totals(charges).earned);
  $('error').hidden=true;
  lastClock='';
  ledger();
  tick();
  manageScreen();
  if(dialog.open) preview();
}
function tab(book){
  $('home').hidden=book;
  $('book').hidden=!book;
  $(book?'ledgerTab':'timerTab').setAttribute('aria-current','page');
  $(book?'timerTab':'ledgerTab').removeAttribute('aria-current');
  window.scrollTo(0,0);
  attempt(()=>refresh());
}
$('timerTab').onclick=$('ongoing').onclick=()=>tab(false);
$('ledgerTab').onclick=$('ledger').onclick=()=>tab(true);
$('start').onclick=()=>attempt(()=>{
  refresh(start());
  toast('기본 발마사지 · '+money(BASE_WON)+' 적립');
  announce(true);
});
$('extend').onclick=()=>attempt(()=>{
  refresh(extend());
  window.speechSynthesis?.cancel();
  toast('5분 연장 · '+money(EXTRA_WON)+' 적립');
});
$('pause').onclick=()=>attempt(()=>{
  refresh(pause());
  window.speechSynthesis?.cancel();
  $('toast').textContent='';
});
$('resume').onclick=()=>attempt(()=>{
  refresh(resume());
  if(!state.session.warned) announce(true);
});
$('stop').onclick=()=>{
  $('stopDialog').dataset.session=state.session.id;
  $('stopDialog').showModal();
};
$('cancelStop').onclick=()=>$('stopDialog').close();
$('confirmStop').onclick=()=>attempt(()=>{
  $('stopDialog').close();
  if(getState().session?.id!==$('stopDialog').dataset.session) return refresh();
  refresh(stopTimer());
  window.speechSynthesis?.cancel();
  $('toast').textContent='';
});
function choose(value) {
  if(value>='1900-01-01'&&value<='9999-12-31') selected=value;
  if(state) ledger();
}
function moveDay(by) {
  const d=new Date(selected+'T12:00:00');
  d.setDate(d.getDate()+by);
  choose(stamp(d));
}
$('prevDay').onclick=()=>moveDay(-1);
$('nextDay').onclick=()=>moveDay(1);
$('today').onclick=()=>choose(today());
$('chosen').onchange=e=>choose(e.target.value);

const readAmount=()=>/^\d+$/.test(amount.value.replaceAll(',','')) ? Number(amount.value.replaceAll(',','')):0;
function preview() {
  const n=readAmount();
  const after=totals(state.transactions).balance+(kind==='deposit'?-n:n);
  $('after').textContent=money(after);
  $('feedback').textContent=kind==='deposit'&&after<0?'받을 잔액을 초과해요. 금액을 다시 확인해 주세요.':'';
}
function openForm(type) {
  if(!state) return;
  kind=type;
  const received=type==='deposit';
  $('heading').textContent=received?'입금 처리':'스페셜 서비스';
  $('detail').textContent=received?'실제로 입금받은 금액만큼 받을 잔액에서 빼요.':'입력한 금액을 오늘의 저축금에 더해요.';
  $('received').hidden=!received;
  date.disabled=!received;
  date.required=received;
  date.max=date.value=today();
  $('amountLabel').textContent=received?'입금액':'적립 금액';
  form.querySelector('[type=submit]').textContent=received?'입금 기록하기':'적립하기';
  amount.value='';
  preview();
  dialog.showModal();
  amount.focus();
}
document.querySelectorAll('[data-kind]').forEach(el=>el.onclick=()=>openForm(el.dataset.kind));
$('close').onclick=()=>dialog.close();
amount.oninput=preview;
form.querySelectorAll('[data-add]').forEach(el=>el.onclick=()=>{
  const value=readAmount()+Number(el.dataset.add);
  if(value<1e15) amount.value=String(value);
  preview();
});
form.onsubmit=e=>{
  e.preventDefault();
  if(!dialog.open) return;
  attempt(()=>{
    const n=readAmount();
    if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(amount.value)||!Number.isSafeInteger(n)||n<=0)
      throw new Error('금액을 1원 이상의 숫자로 입력해 주세요.');
    const paid=kind==='deposit';
    const at=paid?dayForPayment(date.value):Date.now();
    const next=paid?deposit(n,at):special(n,at);
    selected=stamp(new Date(at));
    dialog.close();
    refresh(next);
    toast(money(n)+(paid?' 입금을 기록했어요.':'을 적립했어요.'));
  });
};
function dayForPayment(day) {
  const at=new Date(day+'T00:00:00'),now=new Date();
  at.setHours(now.getHours(),now.getMinutes(),now.getSeconds(),now.getMilliseconds());
  return at.getTime();
}

// 파일은 브라우저에서만 읽고 쓴다. 사용자가 확인한 거래만 장부에 저장한다.
const backupDialog=$('backupDialog'), backupFile=$('backupFile');
let review=null;

function backupStatus(message, error=false) {
  $('backupStatus').textContent=message;
  $('backupStatus').classList.toggle('error',error);
}
function backupMenu() {
  review=null;
  backupFile.value='';
  $('backupTitle').textContent='기록 백업·복원';
  $('backupMenu').hidden=false;
  $('restoreReview').hidden=true;
  backupStatus('');
}
$('manageBackup').onclick=()=>{
  backupMenu();
  backupDialog.showModal();
};
$('closeBackup').onclick=()=>backupDialog.close();
backupDialog.onclose=backupMenu;
$('cancelRestore').onclick=()=>{
  backupMenu();
  $('chooseBackup').focus();
};

function downloadBackup(file) {
  const link=document.createElement('a');
  link.href=URL.createObjectURL(file);
  link.download=file.name;
  backupDialog.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}
$('exportBackup').onclick=async()=>{
  backupStatus('');
  let text;
  try { text=createBackup(); }
  catch(e) { return backupStatus(e.message,true); }
  try {
    const d=new Date();
    const name='꽁냥-발마사지-'+stamp(d)+'-'+two(d.getHours())+two(d.getMinutes())+two(d.getSeconds())+'.json';
    const file=new File([text],name,{type:'application/json'});
    const share={files:[file]};
    // iOS 공유 메뉴의 ‘파일에 저장’을 우선 사용한다. JSON 공유가 안 되면 직접 다운로드한다.
    try {
      if(navigator.share && navigator.canShare?.(share)) {
        await navigator.share(share);
        return;
      }
    } catch(e) {
      if(e.name==='AbortError') return;
    }
    downloadBackup(file);
    backupStatus('다운로드한 파일을 확인해 주세요. 아이폰에서는 파일 앱의 다운로드 폴더를 확인하세요.');
  } catch {
    backupStatus('백업 파일을 만들 수 없어요. 기기의 저장 공간을 확인해 주세요.',true);
  }
};
$('chooseBackup').onclick=()=>{
  backupStatus('');
  backupFile.value='';
  backupFile.click();
};
backupFile.onchange=async()=>{
  const file=backupFile.files[0];
  if(!file) return;
  if(file.size>16*1024*1024) return backupStatus('16MB 이하의 백업 파일을 선택해 주세요.',true);
  let text;
  try { text=await file.text(); }
  catch { return backupStatus('파일을 열 수 없어요. 기기에 저장된 파일인지 확인해 주세요.',true); }
  if(!backupDialog.open || backupFile.files[0]!==file) return;
  try {
    const plan=previewBackup(text);
    if(!plan.added) {
      backupStatus(plan.count?'모든 기록이 이미 있어요. 추가할 거래가 없어요.':'백업 파일에 기록이 없어요.');
      return;
    }
    review=plan;
    $('backupTitle').textContent='복원할 기록 확인';
    $('backupDate').textContent=new Date(plan.createdAt).toLocaleString('ko-KR',{dateStyle:'long',timeStyle:'short'})+'에 만든 백업';
    $('fileCount').textContent=records(plan.count);
    $('skipCount').textContent=records(plan.count-plan.added);
    $('addCount').textContent=records(plan.added);
    $('restoredBalance').textContent=money(plan.after.balance);
    $('applyBackup').textContent=records(plan.added)+' 복원하기';
    $('backupMenu').hidden=true;
    $('restoreReview').hidden=false;
    $('cancelRestore').focus();
  } catch(e) {
    backupStatus(e.message,true);
  }
};
$('applyBackup').onclick=()=>{
  if(!review) return;
  const {added}=review;
  let updated;
  try { updated=applyBackup(review); }
  catch(e) {
    backupMenu();
    backupStatus(e.message,true);
    return;
  }
  backupDialog.close();
  refresh(updated);
  toast('거래 '+records(added)+'을 복원했어요.');
};

window.addEventListener('storage',e=>{if(e.key!=='cozy-check-storage') attempt(()=>refresh());});
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden) attempt(()=>refresh());
  else manageScreen();
});
window.addEventListener('pageshow',()=>attempt(()=>refresh()));
attempt(()=>refresh());
setInterval(()=>attempt(tick),200);

const offlineBadge=$('offlineBadge');
const installation=$('installation');
offlineBadge.onclick=()=>installation.showModal();
$('dismissHelp').onclick=()=>installation.close();
function offlineStatus(phase,short,title,detail) {
  offlineBadge.dataset.phase=phase;
  offlineBadge.querySelector('span').textContent=short;
  offlineBadge.setAttribute('aria-label',title+' · 아이폰 설치 방법');
  $('offlineTitle').textContent=title;
  $('offlineInfo').textContent=detail;
  $('retrySetup').hidden=phase!=='failed';
}
let checkNumber=0;
async function setupOffline() {
  const check=++checkNumber;
  offlineStatus('waiting','준비 중','오프라인 사용 준비 중','처음 한 번은 인터넷에 연결해 주세요.');
  let timer;
  try {
    if(!navigator.serviceWorker || !window.isSecureContext) throw new Error();
    await Promise.race([
      (async()=>{
        await navigator.serviceWorker.register('./sw.js');
        const registration=await navigator.serviceWorker.ready;
        const worker=navigator.serviceWorker.controller||registration.active;
        const channel=new MessageChannel();
        const present=new Promise(resolve=>channel.port1.onmessage=event=>resolve(event.data));
        worker.postMessage('offline-check',[channel.port2]);
        if(!await present) throw new Error();
        channel.port1.close();
        // A private window may allow the cache while blocking the ledger.
        localStorage.setItem('cozy-check-storage','1');
        localStorage.removeItem('cozy-check-storage');
      })(),
      new Promise((_,reject)=>{timer=setTimeout(reject,35000);})
    ]);
    if(check===checkNumber) offlineStatus('ready','준비 완료','오프라인 사용 준비 완료','이 기기에 앱을 저장했어요. 인터넷 없이도 타이머와 저축금 내역을 사용할 수 있어요.');
  } catch {
    if(check===checkNumber) offlineStatus('failed','준비 필요','오프라인 준비가 필요해요','Safari에서 인터넷에 연결한 뒤 다시 확인해 주세요. 저장 공간과 사이트 데이터 허용 여부도 확인하세요.');
  } finally {clearTimeout(timer);}
}
$('retrySetup').onclick=()=>location.reload();
navigator.serviceWorker?.addEventListener('controllerchange',setupOffline);
setupOffline();
