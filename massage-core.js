// 타이머와 거래내역을 한 키에 저장해 시작·연장과 적립이 함께 반영되도록 한다.
const STORAGE_KEY = 'cozy-foot-massage-v1';
const BASE_MS = 20 * 60_000;
const EXTRA_MS = 5 * 60_000;
export const BASE_WON = 1_000;
export const EXTRA_WON = 500;
const NOTICE_MS = 30_000;

function newId() {
  return globalThis.crypto?.randomUUID?.() ?? Date.now() + '-' + Math.random().toString(36).slice(2);
}

function validTime(value) {
  return Number.isSafeInteger(value) && Number.isFinite(new Date(value).getTime());
}

function validSession(s) {
  if (s === null) return true;
  if (!s || typeof s.id !== 'string' || !validTime(s.startedAt) || !validTime(s.endsAt) ||
      typeof s.warned !== 'boolean' || !Number.isSafeInteger(s.extensions) || s.extensions < 0) return false;
  // 예전 세션에 없는 일시정지 정보는 경과 시간 0으로 취급한다.
  const { pausedMs = 0, pausedAt, stoppedAt } = s;
  if (!Number.isSafeInteger(pausedMs) || pausedMs < 0 ||
      s.endsAt !== s.startedAt + BASE_MS + EXTRA_MS * s.extensions + pausedMs) return false;
  if (pausedAt != null) {
    return stoppedAt == null && validTime(pausedAt) && pausedAt >= s.startedAt + pausedMs && pausedAt < s.endsAt;
  }
  return stoppedAt == null || (validTime(stoppedAt) && stoppedAt >= s.startedAt + pausedMs);
}

function running(s, now) {
  return s && s.stoppedAt == null && s.pausedAt == null && now < s.endsAt;
}

function validAmount(amount) {
  return Number.isSafeInteger(amount) && amount > 0;
}

// 날짜별로 걸러낸 거래와 전체 거래에 같은 계산을 사용한다. 초과 입금 시 음수 잔액도 허용한다.
export function totals(transactions) {
  if (!Array.isArray(transactions)) throw new Error('거래내역 형식이 올바르지 않아요.');
  let earned = 0, paid = 0;
  for (const tx of transactions) {
    if (!validAmount(tx?.amount)) throw new Error('금액은 1원 이상의 정수로 입력해 주세요.');
    if (tx.type === 'deposit') paid += tx.amount;
    else if (tx.type === 'base' || tx.type === 'extension' || tx.type === 'special') earned += tx.amount;
    else throw new Error('알 수 없는 거래 유형이에요.');
  }
  if (!Number.isSafeInteger(earned) || !Number.isSafeInteger(paid)) {
    throw new Error('합계가 정확하게 계산할 수 있는 금액 범위를 넘어요.');
  }
  return { earned, paid, balance: earned - paid };
}

export function getState() {
  let raw;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    throw new Error('기기 저장소를 열 수 없어요. 브라우저의 사이트 데이터 설정을 확인해 주세요.');
  }
  if (raw === null) return { session: null, transactions: [] };
  try {
    const state = JSON.parse(raw);
    totals(state.transactions);
    // 이전 버전에서 시작한 마사지는 기본 적립 내역이 없어도 유효하다.
    const charged = new Set();
    if (validSession(state.session) && state.transactions.every(tx => {
      if (typeof tx.id !== 'string' || !validTime(tx.at)) return false;
      if (tx.type === 'extension') return typeof tx.sessionId === 'string' && tx.amount === EXTRA_WON;
      if (tx.type !== 'base') return true;
      if (typeof tx.sessionId !== 'string' || tx.amount !== BASE_WON || charged.has(tx.sessionId)) return false;
      charged.add(tx.sessionId);
      return true;
    })) return state;
  } catch {
    // 읽기에 실패했을 때 기존 기록을 빈 상태로 덮어쓰지 않는다.
  }
  throw new Error('저장된 마사지 기록을 읽을 수 없어요. 원본은 그대로 보존했어요.');
}

function save(state) {
  totals(state.transactions);
  if (!validSession(state.session)) throw new Error('마사지 시간을 확인해 주세요.');
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    throw new Error('저장하지 못했어요. 기기의 여유 공간과 브라우저 설정을 확인해 주세요.');
  }
  return state;
}

export function start() {
  const state = getState();
  const now = Date.now();
  if (state.session?.pausedAt != null || running(state.session, now)) throw new Error('이미 마사지가 진행 중이에요.');
  state.session = {
    id: newId(), startedAt: now, endsAt: now + BASE_MS, warned: false, extensions: 0,
    pausedAt: null, stoppedAt: null, pausedMs: 0
  };
  state.transactions.push({ id: newId(), type: 'base', amount: BASE_WON, at: now, sessionId: state.session.id });
  return save(state);
}

export function pause() {
  const state = getState();
  const now = Date.now();
  if (!running(state.session, now)) throw new Error('진행 중인 마사지만 일시정지할 수 있어요.');
  state.session.pausedAt = now;
  return save(state);
}

export function resume() {
  const state = getState();
  const s = state.session;
  if (s?.pausedAt == null) throw new Error('일시정지한 마사지만 이어갈 수 있어요.');
  const elapsed = Date.now() - s.pausedAt;
  if (elapsed < 0) throw new Error('기기 시간을 확인해 주세요.');
  s.pausedMs = (s.pausedMs ?? 0) + elapsed;
  s.endsAt += elapsed;
  s.pausedAt = null;
  return save(state);
}

export function stop() {
  const state = getState();
  const s = state.session;
  const now = Date.now();
  if (s?.pausedAt == null && !running(s, now)) throw new Error('종료할 마사지가 없어요.');
  s.pausedAt = null;
  s.stoppedAt = now;
  return save(state);
}

// 화면 표시용 반올림과 무관하게 실제 남은 밀리초로 판단한다.
export function warn() {
  const state = getState();
  const s = state.session;
  const now = Date.now();
  if (!running(s, now) || s.warned || s.endsAt - now > NOTICE_MS) return false;
  s.warned = true;
  save(state);
  return true;
}

export function extend() {
  const state = getState();
  const s = state.session;
  const now = Date.now();
  if (!running(s, now)) throw new Error('마사지가 진행 중일 때만 연장할 수 있어요.');
  s.endsAt += EXTRA_MS;
  s.extensions++;
  s.warned = false;
  state.transactions.push({ id: newId(), type: 'extension', amount: EXTRA_WON, at: now, sessionId: s.id });
  return save(state);
}

function record(type, amount, at) {
  if (!validAmount(amount)) throw new Error('금액은 1원 이상의 정수로 입력해 주세요.');
  if (!validTime(at)) throw new Error('거래 날짜와 시각을 확인해 주세요.');
  const state = getState();
  state.transactions.push({ id: newId(), type, amount, at });
  return save(state);
}

export function special(amount, at = Date.now()) {
  return record('special', amount, at);
}

export function deposit(amount, at = Date.now()) {
  return record('deposit', amount, at);
}
