const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const QRCode = require('qrcode');

const APP_VERSION = require('./package.json').version;
const PORT = parseInt(process.env.PORT || '8096', 10);
const DATA_DIR = process.env.QUIZ_DATA_DIR || path.join(__dirname, 'data');
const AUDIO_DIR = process.env.QUIZ_AUDIO_DIR || path.join(__dirname, 'media', 'audio');
const QUESTIONS_FILE = path.join(DATA_DIR, 'questions.json');
const AUDIO_TRACKS_FILE = path.join(DATA_DIR, 'audio_tracks.json');
const USED_FILE = path.join(DATA_DIR, 'used_questions.json');
const STATS_FILE = path.join(DATA_DIR, 'stats.json');

const DIFFICULTY_META = {
  leicht:  { label: 'Leicht',  points: 100, order: 1 },
  mittel:  { label: 'Mittel',  points: 200, order: 2 },
  schwer:  { label: 'Schwer',  points: 300, order: 3 },
  experte: { label: 'Experte', points: 400, order: 4 }
};

const DEFAULT_CATEGORIES = [
  'Politik & Gesellschaft',
  'Musik',
  'Geographie',
  'Geschichte',
  'Wissenschaft & Natur',
  'Film, TV & Serien',
  'Sport',
  'Literatur & Sprache',
  'Alltag, Essen & Kultur',
  'Kunst, Architektur & Religion'
];

function sanitizeVersion(v) {
  const clean = String(v || '').trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 16);
  return clean || 'alt';
}

function setNoCacheHeaders(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    console.error(`[WARN] Konnte ${filePath} nicht lesen:`, err.message);
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.tmp.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function getLocalIPv4() {
  if (process.env.PUBLIC_HOST) return process.env.PUBLIC_HOST;
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) candidates.push(net.address);
    }
  }
  const lan = candidates.find(ip => ip.startsWith('192.168.') || ip.startsWith('10.'));
  return lan || candidates[0] || '192.168.1.246';
}

function normalizeAnswer(str) {
  if (typeof str !== 'string') return '';
  return str
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/^[.,;:!?"'„“‚‘()[\]{}–—-]+|[.,;:!?"'„“‚‘()[\]{}–—-]+$/g, '')
    .trim();
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

ensureDir(DATA_DIR);
ensureDir(AUDIO_DIR);

let baseQuestions = [];
let audioTokenMap = new Map();
let allQuestions = [];
let usedData = readJson(USED_FILE, { usedIds: [], cyclesCompleted: 0, lastReset: null });
let statsData = readJson(STATS_FILE, { players: {}, history: [] });

if (!Array.isArray(statsData.history)) statsData.history = [];
if (!statsData.players || typeof statsData.players !== 'object') statsData.players = {};
let historyChanged = false;
for (const entry of statsData.history) {
  if (!entry.id) {
    entry.id = crypto.randomUUID();
    historyChanged = true;
  }
}
if (historyChanged) writeJsonAtomic(STATS_FILE, statsData);

function loadDataPool() {
  baseQuestions = readJson(QUESTIONS_FILE, []);
  if (!Array.isArray(baseQuestions)) baseQuestions = [];

  audioTokenMap.clear();
  const rawAudio = readJson(AUDIO_TRACKS_FILE, []);
  const audioQuestions = [];

  if (Array.isArray(rawAudio)) {
    for (const track of rawAudio) {
      if (!track || !track.audio_file || !track.answer) continue;
      const resolved = path.resolve(AUDIO_DIR, path.basename(track.audio_file));
      if (!fs.existsSync(resolved)) {
        console.warn(`[AUDIO] Datei fehlt (übersprungen): ${track.audio_file}`);
        continue;
      }
      const token = crypto.randomBytes(12).toString('hex');
      audioTokenMap.set(token, {
        filePath: resolved,
        start_sec: Number(track.start_sec || 0),
        duration_sec: Number(track.duration_sec || 20),
        hint_start_sec: track.hint_start_sec !== undefined ? Number(track.hint_start_sec) : null,
        hint_duration_sec: Number(track.hint_duration_sec || 20)
      });
      const diff = DIFFICULTY_META[track.difficulty] ? track.difficulty : 'mittel';
      audioQuestions.push({
        id: track.id || `audio_${token.slice(0, 8)}`,
        category: track.category || 'Musik',
        difficulty: diff,
        points: Number(track.points || DIFFICULTY_META[diff].points),
        type: 'audio',
        question: track.question || 'Wie heißt dieser Song bzw. wer interpretiert ihn?',
        options: Array.isArray(track.options) && track.options.length === 4 ? track.options : null,
        answer: String(track.answer),
        accepted_answers: Array.isArray(track.accepted_answers) && track.accepted_answers.length
          ? track.accepted_answers
          : [String(track.answer)],
        source: track.source || 'Lokale Audiodatei',
        source_url: track.source_url || '',
        explanation: track.explanation || '',
        _audioToken: token,
        _audioMeta: {
          token,
          start_sec: Number(track.start_sec || 0),
          duration_sec: Number(track.duration_sec || 20),
          hint_start_sec: track.hint_start_sec !== undefined ? Number(track.hint_start_sec) : null,
          hint_duration_sec: Number(track.hint_duration_sec || 20)
        }
      });
    }
  }

  const normalizedBase = baseQuestions.map(q => {
    const diff = DIFFICULTY_META[q.difficulty] ? q.difficulty : 'mittel';
    const accepted = Array.isArray(q.accepted_answers) && q.accepted_answers.length
      ? q.accepted_answers
      : [String(q.answer)];
    return {
      ...q,
      difficulty: diff,
      points: Number(q.points || DIFFICULTY_META[diff].points),
      type: q.type === 'mc' ? 'mc' : 'text',
      accepted_answers: accepted
    };
  });

  allQuestions = [...normalizedBase, ...audioQuestions];
  console.log(`[POOL] ${normalizedBase.length} Text/MC-Fragen + ${audioQuestions.length} Audio-Fragen geladen.`);
}

loadDataPool();

function saveUsed() {
  writeJsonAtomic(USED_FILE, usedData);
}

function saveStats() {
  writeJsonAtomic(STATS_FILE, statsData);
}

function saveAcceptedAnswerToDisk(questionId, answerText) {
  const clean = answerText.trim();
  if (!clean) return;
  const idx = baseQuestions.findIndex(q => q.id === questionId);
  if (idx !== -1) {
    if (!Array.isArray(baseQuestions[idx].accepted_answers)) {
      baseQuestions[idx].accepted_answers = [String(baseQuestions[idx].answer)];
    }
    const normNew = normalizeAnswer(clean);
    if (!baseQuestions[idx].accepted_answers.some(a => normalizeAnswer(a) === normNew)) {
      baseQuestions[idx].accepted_answers.push(clean);
      writeJsonAtomic(QUESTIONS_FILE, baseQuestions);
    }
  }
  const poolIdx = allQuestions.findIndex(q => q.id === questionId);
  if (poolIdx !== -1) {
    const normNew = normalizeAnswer(clean);
    if (!allQuestions[poolIdx].accepted_answers.some(a => normalizeAnswer(a) === normNew)) {
      allQuestions[poolIdx].accepted_answers.push(clean);
    }
  }
}

function getAvailableCategories() {
  const set = new Set(DEFAULT_CATEGORIES);
  for (const q of allQuestions) set.add(q.category);
  return Array.from(set).filter(cat => allQuestions.some(q => q.category === cat));
}

function getConfiguredCategories() {
  const configured = String(process.env.QUIZ_CATEGORIES || '').split('|').filter(Boolean);
  const available = getAvailableCategories();
  const selected = configured.filter(category => available.includes(category));
  return selected.length > 0 ? selected : available;
}

const state = {
  phase: 'lobby',
  stateVersion: 0,
  moderatorPlayerId: null,
  moderatorAvailable: false,
  isTestGame: false,
  testQuestionIds: [],
  config: {
    maxPlayers: 3,
    roundCount: 20,
    mode: 'sequential',
    questionTypeFilter: 'all',
    includeAudio: true,
    selectedCategories: getConfiguredCategories()
  },
  players: [],
  activePlayerIndex: 0,
  questionsPlayed: 0,
  currentQuestion: null,
  submissions: {},
  evaluation: null,
  undoStack: [],
  notice: null,
  roundStartTime: null
};

function getTargetRoundCount() {
  return state.isTestGame ? Math.min(3, Math.max(1, getEligibleQuestions().length || 3)) : state.config.roundCount;
}

function getEligibleQuestions(filterCat = null, filterDiff = null) {
  const catSet = new Set(state.config.selectedCategories);
  return allQuestions.filter(q => {
    if (!catSet.has(q.category)) return false;
    if (filterCat && q.category !== filterCat) return false;
    if (filterDiff && q.difficulty !== filterDiff) return false;
    if (q.type === 'audio' && !state.config.includeAudio) return false;
    if (state.config.questionTypeFilter === 'mc' && q.type !== 'mc' && !(q.type === 'audio' && q.options)) return false;
    if (state.config.questionTypeFilter === 'text' && q.type !== 'text' && !(q.type === 'audio' && !q.options)) return false;
    return true;
  });
}

function getUnusedQuestions(filterCat = null, filterDiff = null) {
  const eligible = getEligibleQuestions(filterCat, filterDiff);
  if (state.isTestGame) {
    const usedTest = new Set(state.testQuestionIds);
    const fresh = eligible.filter(q => !usedTest.has(q.id));
    return fresh.length > 0 ? fresh : eligible;
  }
  const usedSet = new Set(usedData.usedIds);
  return eligible.filter(q => !usedSet.has(q.id));
}

function getPoolSummary() {
  const usedSet = new Set(usedData.usedIds);
  const categories = getAvailableCategories();
  const matrix = {};
  for (const cat of categories) {
    matrix[cat] = {};
    for (const diff of Object.keys(DIFFICULTY_META)) {
      const all = allQuestions.filter(q => q.category === cat && q.difficulty === diff && (q.type !== 'audio' || state.config.includeAudio));
      const eligible = getEligibleQuestions(cat, diff);
      const remaining = eligible.filter(q => !usedSet.has(q.id)).length;
      matrix[cat][diff] = { total: all.length, eligible: eligible.length, remaining };
    }
  }
  const totalEligible = getEligibleQuestions().length;
  const totalRemaining = totalEligible - getEligibleQuestions().filter(q => usedSet.has(q.id)).length;
  const audioCount = allQuestions.filter(q => q.type === 'audio').length;
  return {
    totalQuestions: allQuestions.length,
    audioQuestions: audioCount,
    totalEligible,
    totalRemaining,
    usedCount: usedData.usedIds.length,
    cyclesCompleted: usedData.cyclesCompleted || 0,
    categories,
    matrix
  };
}

function getActivePlayers() {
  return state.players.filter(p => !p.absent && p.connected);
}

function getVoters() {
  const onlineActive = state.players.filter(p => !p.absent && p.connected);
  return onlineActive.length > 0 ? onlineActive : state.players.filter(p => !p.absent);
}

function pickNextActivePlayerIndex(fromIndex) {
  if (state.players.length === 0) return 0;
  for (let step = 1; step <= state.players.length; step++) {
    const idx = (fromIndex + step) % state.players.length;
    if (!state.players[idx].absent && state.players[idx].connected) return idx;
  }
  for (let step = 1; step <= state.players.length; step++) {
    const idx = (fromIndex + step) % state.players.length;
    if (!state.players[idx].absent) return idx;
  }
  return 0;
}

function ensurePlayerStatsRecord(name) {
  if (!statsData.players[name]) {
    statsData.players[name] = {
      name,
      gamesPlayed: 0,
      gamesWon: 0,
      totalScore: 0,
      answered: 0,
      correct: 0,
      autoCorrect: 0,
      teamCorrect: 0,
      wrong: 0,
      dontKnow: 0,
      byCategory: {}
    };
  }
  return statsData.players[name];
}

function sanitizeQuestionForClient(q, revealAnswer = false) {
  if (!q) return null;
  const base = {
    id: q.id,
    category: q.category,
    difficulty: q.difficulty,
    difficultyLabel: DIFFICULTY_META[q.difficulty]?.label || q.difficulty,
    points: q.points,
    type: q.type,
    question: q.question,
    options: q._shuffledOptions || (Array.isArray(q.options) ? q.options : null),
    isAudio: q.type === 'audio',
    audioMeta: q.type === 'audio' ? q._audioMeta : null
  };
  if (revealAnswer) {
    base.answer = q.answer;
    base.accepted_answers = q.accepted_answers;
    base.source = q.source || '';
    base.source_url = q.source_url || '';
    base.explanation = q.explanation || '';
  }
  return base;
}

function getProgressInfo() {
  const target = getTargetRoundCount();
  const played = state.questionsPlayed;
  const currentNum = (state.phase === 'answering' || state.phase === 'evaluating')
    ? Math.min(played + 1, target)
    : played;
  const remaining = Math.max(0, target - played);
  return { played, currentNum, target, remaining };
}

function needsTeamVote(entry, q) {
  if (!entry || !q) return false;
  if (entry.submittedType !== 'answer') return false;
  if (entry.status === 'auto_correct') return false;
  if (q.type === 'mc' || (q.type === 'audio' && Array.isArray(q.options))) return false;
  return true;
}

function buildPendingReviews(q) {
  if (state.phase !== 'evaluating' || !state.evaluation || state.evaluation.finalized || !q) return [];
  const voterIds = getVoters().map(v => v.id);
  const out = [];
  for (const p of state.players) {
    const r = state.evaluation.results[p.id];
    if (!needsTeamVote(r, q)) continue;
    const votes = r.votes || {};
    let yesCount = 0;
    let noCount = 0;
    for (const vid of voterIds) {
      if (votes[vid] === 'correct') yesCount += 1;
      else if (votes[vid] === 'wrong') noCount += 1;
    }
    out.push({
      playerId: p.id,
      name: p.name,
      value: r.value,
      status: r.status,
      yesCount,
      noCount,
      totalVoters: voterIds.length,
      votes
    });
  }
  return out;
}

function buildHostPayload() {
  const reveal = state.phase === 'evaluating';
  const progress = getProgressInfo();
  const playerStatuses = state.players.map((p, idx) => {
    const sub = state.submissions[p.id];
    let subState = 'waiting';
    if (p.absent) subState = 'absent';
    else if (sub) subState = sub.type === 'dont_know' ? 'dont_know' : 'submitted';
    return {
      id: p.id,
      name: p.name,
      score: p.score,
      connected: p.connected,
      absent: p.absent,
      isActive: idx === state.activePlayerIndex,
      subState,
      clientVersion: p.clientVersion || 'alt',
      roundStats: p.roundStats
    };
  });

  return {
    appVersion: APP_VERSION,
    stateVersion: state.stateVersion,
    phase: state.phase,
    isTestGame: state.isTestGame,
    moderatorPlayerId: state.moderatorPlayerId,
    moderatorName: state.players.find(player => player.id === state.moderatorPlayerId)?.name || null,
    config: state.config,
    players: playerStatuses,
    activePlayerIndex: state.activePlayerIndex,
    questionsPlayed: progress.played,
    questionNumber: progress.currentNum,
    targetRoundCount: progress.target,
    questionsRemaining: progress.remaining,
    currentQuestion: sanitizeQuestionForClient(state.currentQuestion, reveal),
    evaluation: state.evaluation,
    pendingReviews: buildPendingReviews(state.currentQuestion),
    canUndo: state.undoStack.length > 0,
    pool: getPoolSummary(),
    lanUrl: `http://${getLocalIPv4()}:${PORT}/play`,
    notice: state.notice
  };
}

function buildPlayerPayload(playerId) {
  const pIdx = state.players.findIndex(p => p.id === playerId);
  const player = pIdx >= 0 ? state.players[pIdx] : null;
  const progress = getProgressInfo();
  const connectedCount = state.players.filter(p => p.connected).length;
  const pool = getPoolSummary();

  if (!player) {
    return {
      appVersion: APP_VERSION,
      stateVersion: state.stateVersion,
      joined: false,
      phase: state.phase,
      moderatorClaimed: Boolean(state.moderatorPlayerId),
      lobbyFull: connectedCount >= state.config.maxPlayers,
      playerCount: connectedCount,
      maxPlayers: state.config.maxPlayers,
      pool: {
        totalEligible: pool.totalEligible,
        totalRemaining: pool.totalRemaining
      }
    };
  }
  const sub = state.submissions[player.id];
  const reveal = state.phase === 'evaluating';
  const evalEntry = state.evaluation && state.evaluation.results ? state.evaluation.results[player.id] : null;

  return {
    appVersion: APP_VERSION,
    stateVersion: state.stateVersion,
    joined: true,
    isTestGame: state.isTestGame,
    player: {
      id: player.id,
      name: player.name,
      score: player.score,
      absent: player.absent,
      isActive: pIdx === state.activePlayerIndex
    },
    isModerator: state.moderatorPlayerId === player.id,
    moderatorName: state.players.find(item => item.id === state.moderatorPlayerId)?.name || null,
    canClaimModerator: !state.moderatorPlayerId && (
      state.phase === 'lobby' || state.phase === 'summary' || state.moderatorAvailable
    ),
    phase: state.phase,
    mode: state.config.mode,
    questionTypeFilter: state.config.questionTypeFilter,
    includeAudio: state.config.includeAudio,
    activePlayerName: state.players[state.activePlayerIndex]?.name || '',
    questionNumber: progress.currentNum,
    questionsPlayed: progress.played,
    roundCount: progress.target,
    questionsRemaining: progress.remaining,
    playerCount: connectedCount,
    maxPlayers: state.config.maxPlayers,
    canUndo: state.undoStack.length > 0,
    pool: {
      categories: state.config.selectedCategories,
      matrix: pool.matrix,
      totalEligible: pool.totalEligible,
      totalRemaining: pool.totalRemaining
    },
    currentQuestion: sanitizeQuestionForClient(state.currentQuestion, reveal),
    mySubmission: sub ? { type: sub.type, value: sub.value } : null,
    myEvaluation: evalEntry || null,
    pendingReviews: buildPendingReviews(state.currentQuestion),
    evaluationFinalized: state.evaluation ? state.evaluation.finalized : false,
    hasPending: state.evaluation
      ? Object.values(state.evaluation.results).some(r => r.status === 'pending_review')
      : false,
    leaderboard: [...state.players].filter(x => x.connected).sort((a, b) => b.score - a.score).map(x => ({ name: x.name, score: x.score }))
  };
}

function broadcastState() {
  state.stateVersion += 1;
}

function broadcastNotice(text, level = 'info') {
  state.notice = { text, level, ts: Date.now() };
}

// --- Core Game Actions ---
function startQuestion(questionObj) {
  const shuffledOpts = Array.isArray(questionObj.options) && questionObj.options.length === 4
    ? shuffleArray(questionObj.options)
    : null;
  state.currentQuestion = { ...questionObj, _shuffledOptions: shuffledOpts };
  if (state.isTestGame) state.testQuestionIds.push(questionObj.id);
  state.submissions = {};
  state.evaluation = null;
  state.phase = 'answering';
  broadcastState();
}

function startNewGame(isTest = false) {
  const activeConnected = state.players.filter(p => p.connected);
  if (activeConnected.length === 0) {
    broadcastNotice('Es muss mindestens 1 Spieler verbunden sein.', 'warn');
    return;
  }
  if (getEligibleQuestions().length === 0) {
    broadcastNotice('Für die aktuellen Filter gibt es keine Fragen.', 'error');
    return;
  }
  state.isTestGame = Boolean(isTest);
  state.testQuestionIds = [];
  for (const p of state.players) {
    p.score = 0;
    p.roundStats = { answered: 0, correct: 0, autoCorrect: 0, teamCorrect: 0, wrong: 0, dontKnow: 0 };
  }
  state.activePlayerIndex = 0;
  const firstActive = state.players.findIndex(p => !p.absent && p.connected);
  if (firstActive >= 0) state.activePlayerIndex = firstActive;
  state.questionsPlayed = 0;
  state.undoStack = [];
  state.roundStartTime = Date.now();
  state.currentQuestion = null;
  state.submissions = {};
  state.evaluation = null;

  if (!state.isTestGame && state.config.mode === 'board') {
    state.phase = 'board';
    broadcastState();
  } else {
    const firstQ = pickNextRandomQuestion();
    if (!firstQ) return;
    startQuestion(firstQ);
  }
}

function pickNextRandomQuestion(filterCat = null, filterDiff = null) {
  let unused = getUnusedQuestions(filterCat, filterDiff);
  if (unused.length === 0) {
    if (filterCat || filterDiff) {
      broadcastNotice('In diesem Feld sind alle Fragen bereits gespielt.', 'warn');
      return null;
    }
    const eligible = getEligibleQuestions();
    if (eligible.length === 0) {
      broadcastNotice('Keine passenden Fragen im Pool gefunden.', 'error');
      return null;
    }
    if (!state.isTestGame) {
      const eligibleIds = new Set(eligible.map(q => q.id));
      usedData.usedIds = usedData.usedIds.filter(id => !eligibleIds.has(id));
      usedData.cyclesCompleted = (usedData.cyclesCompleted || 0) + 1;
      usedData.lastReset = new Date().toISOString();
      saveUsed();
    }
    unused = eligible;
  }
  return unused[Math.floor(Math.random() * unused.length)];
}

function checkAllSubmittedAndEvaluate() {
  if (state.phase !== 'answering') return;
  const active = getActivePlayers();
  if (active.length === 0) return;
  if (active.every(p => Boolean(state.submissions[p.id]))) beginEvaluation();
}

function beginEvaluation() {
  if (!state.currentQuestion) return;
  const q = state.currentQuestion;
  const normAccepted = new Set(q.accepted_answers.map(a => normalizeAnswer(a)));
  normAccepted.add(normalizeAnswer(q.answer));

  const results = {};
  let hasPending = false;

  for (const p of state.players) {
    if (p.absent || !p.connected) {
      results[p.id] = { playerId: p.id, name: p.name, value: '', submittedType: 'absent', status: 'absent', pointsAwarded: 0, saveAlias: false, votes: {} };
      continue;
    }
    const sub = state.submissions[p.id];
    if (!sub || sub.type === 'dont_know' || (sub.type === 'answer' && !sub.value.trim())) {
      results[p.id] = { playerId: p.id, name: p.name, value: sub?.type === 'dont_know' ? 'Weiß ich nicht' : '', submittedType: 'dont_know', status: 'dont_know', pointsAwarded: 0, saveAlias: false, votes: {} };
      continue;
    }

    const rawVal = String(sub.value).trim();
    const normVal = normalizeAnswer(rawVal);

    if (q.type === 'mc' || (q.type === 'audio' && Array.isArray(q.options))) {
      const ok = normVal === normalizeAnswer(q.answer);
      results[p.id] = { playerId: p.id, name: p.name, value: rawVal, submittedType: 'answer', status: ok ? 'auto_correct' : 'auto_wrong', pointsAwarded: ok ? q.points : 0, saveAlias: false, votes: {} };
    } else if (normAccepted.has(normVal)) {
      results[p.id] = { playerId: p.id, name: p.name, value: rawVal, submittedType: 'answer', status: 'auto_correct', pointsAwarded: q.points, saveAlias: false, votes: {} };
    } else {
      hasPending = true;
      results[p.id] = { playerId: p.id, name: p.name, value: rawVal, submittedType: 'answer', status: 'pending_review', pointsAwarded: 0, saveAlias: false, votes: {} };
    }
  }

  state.evaluation = { results, hasPending, finalized: false };
  state.phase = 'evaluating';

  if (!hasPending) finalizeEvaluation();
  else broadcastState();
}

function recalculateUnanimousVote(entry) {
  const q = state.currentQuestion;
  if (!needsTeamVote(entry, q)) return;
  const voterIds = getVoters().map(v => v.id);
  if (voterIds.length === 0) return;

  const votes = entry.votes || {};
  const allVoted = voterIds.every(vid => votes[vid] === 'correct' || votes[vid] === 'wrong');
  if (!allVoted) {
    entry.status = 'pending_review';
    entry.pointsAwarded = 0;
    return;
  }
  const allYes = voterIds.every(vid => votes[vid] === 'correct');
  entry.status = allYes ? 'team_correct' : 'team_wrong';
  entry.pointsAwarded = allYes ? q.points : 0;

  const stillPending = Object.values(state.evaluation.results).some(r => r.status === 'pending_review');
  if (!stillPending && !state.evaluation.finalized) {
    finalizeEvaluation();
  }
}

function finalizeEvaluation() {
  if (state.phase !== 'evaluating' || !state.evaluation || !state.currentQuestion) return;
  if (state.evaluation.finalized) return;

  const undoSnapshot = {
    question: state.currentQuestion,
    submissions: JSON.parse(JSON.stringify(state.submissions)),
    evaluation: JSON.parse(JSON.stringify(state.evaluation)),
    playersBefore: state.players.map(p => ({ id: p.id, score: p.score, roundStats: { ...p.roundStats } })),
    activePlayerIndexBefore: state.activePlayerIndex,
    questionsPlayedBefore: state.questionsPlayed,
    statsDelta: [],
    wasAlreadyUsed: usedData.usedIds.includes(state.currentQuestion.id),
    wasTestGame: state.isTestGame
  };

  const q = state.currentQuestion;
  for (const p of state.players) {
    const r = state.evaluation.results[p.id];
    if (!r || r.status === 'absent') continue;

    const isCorrect = r.status === 'auto_correct' || r.status === 'team_correct';
    const pts = isCorrect ? q.points : 0;
    r.pointsAwarded = pts;
    p.score += pts;

    p.roundStats.answered += 1;
    if (r.status === 'auto_correct') {
      p.roundStats.correct += 1;
      p.roundStats.autoCorrect += 1;
    } else if (r.status === 'team_correct') {
      p.roundStats.correct += 1;
      p.roundStats.teamCorrect += 1;
      if (!state.isTestGame && r.saveAlias && r.value) saveAcceptedAnswerToDisk(q.id, r.value);
    } else if (r.status === 'dont_know') {
      p.roundStats.dontKnow += 1;
    } else {
      p.roundStats.wrong += 1;
    }

    if (!state.isTestGame) {
      const st = ensurePlayerStatsRecord(p.name);
      st.totalScore += pts;
      st.answered += 1;
      if (isCorrect) st.correct += 1;
      if (r.status === 'auto_correct') st.autoCorrect += 1;
      if (r.status === 'team_correct') st.teamCorrect += 1;
      if (r.status === 'dont_know') st.dontKnow += 1;
      if (r.status === 'auto_wrong' || r.status === 'team_wrong') st.wrong += 1;
      if (!st.byCategory[q.category]) st.byCategory[q.category] = { asked: 0, correct: 0 };
      st.byCategory[q.category].asked += 1;
      if (isCorrect) st.byCategory[q.category].correct += 1;
      undoSnapshot.statsDelta.push({ name: p.name, category: q.category, pts, status: r.status });
    }
  }

  if (!state.isTestGame) {
    if (!usedData.usedIds.includes(q.id)) {
      usedData.usedIds.push(q.id);
      saveUsed();
    }
    saveStats();
  }

  state.evaluation.finalized = true;
  state.questionsPlayed += 1;
  state.undoStack.push(undoSnapshot);
  if (state.undoStack.length > 20) state.undoStack.shift();

  broadcastState();
}

function advanceAfterQuestion() {
  if (state.questionsPlayed >= getTargetRoundCount()) {
    finishGameRound();
    return;
  }

  state.activePlayerIndex = pickNextActivePlayerIndex(state.activePlayerIndex);
  state.currentQuestion = null;
  state.submissions = {};
  state.evaluation = null;

  if (!state.isTestGame && state.config.mode === 'board') {
    state.phase = 'board';
    broadcastState();
  } else {
    const nextQ = pickNextRandomQuestion();
    if (!nextQ) {
      finishGameRound();
      return;
    }
    startQuestion(nextQ);
  }
}

function finishGameRound() {
  const sorted = [...state.players].filter(p => p.connected).sort((a, b) => b.score - a.score);
  if (!state.isTestGame) {
    const topScore = sorted[0]?.score ?? 0;
    for (const p of sorted) {
      const st = ensurePlayerStatsRecord(p.name);
      st.gamesPlayed += 1;
      if (p.score === topScore && state.questionsPlayed > 0) st.gamesWon += 1;
    }
    statsData.history.unshift({
      id: crypto.randomUUID(),
      date: new Date().toISOString(),
      mode: state.config.mode,
      questionCount: state.questionsPlayed,
      results: sorted.map(p => ({ name: p.name, score: p.score, roundStats: p.roundStats }))
    });
    if (statsData.history.length > 200) statsData.history = statsData.history.slice(0, 200);
    saveStats();
  }

  state.phase = 'summary';
  state.moderatorPlayerId = null;
  state.moderatorAvailable = false;
  broadcastState();
}

function performUndo() {
  const snap = state.undoStack.pop();
  if (!snap) return;

  for (const before of snap.playersBefore) {
    const p = state.players.find(x => x.id === before.id);
    if (p) {
      p.score = before.score;
      p.roundStats = { ...before.roundStats };
    }
  }

  if (!snap.wasTestGame) {
    for (const d of snap.statsDelta) {
      const st = statsData.players[d.name];
      if (!st) continue;
      st.totalScore = Math.max(0, st.totalScore - d.pts);
      st.answered = Math.max(0, st.answered - 1);
      const isCorrect = d.status === 'auto_correct' || d.status === 'team_correct';
      if (isCorrect) st.correct = Math.max(0, st.correct - 1);
      if (d.status === 'auto_correct') st.autoCorrect = Math.max(0, st.autoCorrect - 1);
      if (d.status === 'team_correct') st.teamCorrect = Math.max(0, st.teamCorrect - 1);
      if (d.status === 'dont_know') st.dontKnow = Math.max(0, st.dontKnow - 1);
      if (d.status === 'auto_wrong' || d.status === 'team_wrong') st.wrong = Math.max(0, st.wrong - 1);
      if (st.byCategory[d.category]) {
        st.byCategory[d.category].asked = Math.max(0, st.byCategory[d.category].asked - 1);
        if (isCorrect) st.byCategory[d.category].correct = Math.max(0, st.byCategory[d.category].correct - 1);
      }
    }
    saveStats();
    if (!snap.wasAlreadyUsed) {
      usedData.usedIds = usedData.usedIds.filter(id => id !== snap.question.id);
      saveUsed();
    }
  }

  state.currentQuestion = snap.question;
  state.submissions = snap.submissions;
  state.evaluation = snap.evaluation;
  state.evaluation.finalized = false;
  state.activePlayerIndex = snap.activePlayerIndexBefore;
  state.questionsPlayed = snap.questionsPlayedBefore;
  state.phase = 'evaluating';
  broadcastNotice('Letzte Wertung wurde rückgängig gemacht.', 'info');
  broadcastState();
}

function removePlayerById(playerId, emitKicked = false) {
  const idx = state.players.findIndex(p => p.id === playerId);
  if (idx === -1) return;
  const removed = state.players[idx];
  if (state.moderatorPlayerId === playerId) {
    state.moderatorPlayerId = null;
    state.moderatorAvailable = state.phase !== 'summary';
  }
  state.players.splice(idx, 1);
  delete state.submissions[playerId];
  if (state.activePlayerIndex >= state.players.length) state.activePlayerIndex = 0;
  broadcastState();
  if (state.phase === 'answering') checkAllSubmittedAndEvaluate();
}

// --- Express App & Routes ---
const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public'), {
  etag: false,
  setHeaders: (res, filePath) => {
    if (/\.(html|js|css)$/i.test(filePath)) setNoCacheHeaders(res);
  }
}));

app.get('/play', (req, res) => {
  setNoCacheHeaders(res);
  res.sendFile(path.join(__dirname, 'public', 'play.html'));
});

app.get('/api/version', (req, res) => {
  setNoCacheHeaders(res);
  res.json({ version: APP_VERSION });
});

app.get('/api/qr', async (req, res) => {
  try {
    const ip = getLocalIPv4();
    const url = `http://${ip}:${PORT}/play`;
    const dataUrl = await QRCode.toDataURL(url, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 320,
      color: { dark: '#0f172a', light: '#ffffff' }
    });
    res.json({ url, dataUrl });
  } catch (err) {
    res.status(500).json({ error: 'QR-Code konnte nicht erzeugt werden.' });
  }
});

app.get('/api/audio/:token', (req, res) => {
  const entry = audioTokenMap.get(req.params.token);
  if (!entry || !fs.existsSync(entry.filePath)) return res.status(404).end();
  const stat = fs.statSync(entry.filePath);
  const fileSize = stat.size;
  const ext = path.extname(entry.filePath).toLowerCase();
  const mime = ext === '.ogg' ? 'audio/ogg' : ext === '.wav' ? 'audio/wav' : ext === '.m4a' ? 'audio/mp4' : 'audio/mpeg';

  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Content-Disposition', 'inline; filename="track"');
  res.setHeader('Accept-Ranges', 'bytes');

  const range = req.headers.range;
  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    if (start >= fileSize || end >= fileSize) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    res.setHeader('Content-Length', (end - start) + 1);
    fs.createReadStream(entry.filePath, { start, end }).pipe(res);
  } else {
    res.setHeader('Content-Length', fileSize);
    fs.createReadStream(entry.filePath).pipe(res);
  }
});

app.get('/api/stats', (req, res) => res.json(statsData));

app.delete('/api/stats/player/:name', (req, res) => {
  const name = req.params.name;
  if (statsData.players && statsData.players[name]) {
    delete statsData.players[name];
    for (const h of statsData.history) {
      if (Array.isArray(h.results)) {
        h.results = h.results.filter(r => r.name !== name);
      }
    }
    statsData.history = statsData.history.filter(h => Array.isArray(h.results) && h.results.length > 0);
    saveStats();
  }
  res.json({ ok: true, stats: statsData });
});

app.delete('/api/stats/history/:gameId/player/:name', (req, res) => {
  const { gameId, name } = req.params;
  const game = statsData.history.find(h => h.id === gameId);
  if (game && Array.isArray(game.results)) {
    game.results = game.results.filter(r => r.name !== name);
    if (game.results.length === 0) {
      statsData.history = statsData.history.filter(h => h.id !== gameId);
    }
    saveStats();
  }
  res.json({ ok: true, stats: statsData });
});

app.get('/api/stats/export.csv', (req, res) => {
  const header = ['Spieler', 'Spiele', 'Siege', 'Gesamtpunkte', 'Fragen', 'Richtig', 'Auto-Richtig', 'Team-Richtig', 'Falsch', 'Weiß ich nicht', 'Quote (%)'];
  const rows = [header.join(';')];
  const players = Object.values(statsData.players).sort((a, b) => b.totalScore - a.totalScore);
  for (const p of players) {
    const pct = p.answered > 0 ? ((p.correct / p.answered) * 100).toFixed(1).replace('.', ',') : '0,0';
    rows.push([
      `"${String(p.name).replace(/"/g, '""')}"`,
      p.gamesPlayed, p.gamesWon, p.totalScore, p.answered, p.correct, p.autoCorrect, p.teamCorrect, p.wrong, p.dontKnow, pct
    ].join(';'));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="quiz-statistik.csv"');
  res.send('\uFEFF' + rows.join('\r\n'));
});

app.get('/api/pool', (req, res) => res.json(getPoolSummary()));

app.post('/api/questions/import', (req, res) => {
  if (state.phase !== 'lobby') {
    return res.status(409).json({ error: 'Fragenpakete können nur in der Lobby importiert werden.' });
  }
  const pack = req.body;
  if (!pack || pack.schemaVersion !== 1 || !Array.isArray(pack.questions) || pack.questions.length === 0) {
    return res.status(400).json({ error: 'Erwartet wird ein JSON-Objekt mit schemaVersion 1 und einem nicht leeren questions-Array.' });
  }

  const normalizeQuestionText = text => String(text || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[?.!,;:„“"']/g, '');
  const existingIds = new Set(baseQuestions.map(question => question.id));
  const existingTexts = new Set(baseQuestions.map(question => normalizeQuestionText(question.question)));
  const incomingIds = new Set();
  const incomingTexts = new Set();
  const acceptedQuestions = [];
  let skipped = 0;
  const validDifficulties = new Set(['leicht', 'mittel', 'schwer', 'experte']);
  const pointsByDifficulty = { leicht: 100, mittel: 200, schwer: 300, experte: 400 };
  const availableCategories = new Set(getAvailableCategories());
  for (const [index, question] of pack.questions.entries()) {
    const position = index + 1;
    if (!question || typeof question !== 'object' || Array.isArray(question)) {
      return res.status(400).json({ error: `Frage ${position} muss ein JSON-Objekt sein.` });
    }
    if (typeof question.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(question.id)) {
      return res.status(400).json({ error: `Frage ${position} hat keine gültige ID.` });
    }
    const normalizedText = normalizeQuestionText(question.question);
    if (existingIds.has(question.id) || incomingIds.has(question.id)
      || (normalizedText && (existingTexts.has(normalizedText) || incomingTexts.has(normalizedText)))) {
      skipped++;
      continue;
    }
    if (typeof question.category !== 'string' || !availableCategories.has(question.category)) {
      return res.status(400).json({ error: `Frage ${position} verwendet einen unbekannten Themenbereich.` });
    }
    if (!validDifficulties.has(question.difficulty) || question.points !== pointsByDifficulty[question.difficulty]) {
      return res.status(400).json({ error: `Frage ${position} hat eine ungültige Schwierigkeit oder Punktzahl.` });
    }
    if (question.type !== 'mc' && question.type !== 'text') {
      return res.status(400).json({ error: `Frage ${position} muss den Typ mc oder text haben.` });
    }
    if (typeof question.question !== 'string' || !question.question.trim()
      || typeof question.answer !== 'string' || !question.answer.trim()
      || !Array.isArray(question.accepted_answers)
      || question.accepted_answers.some(answer => typeof answer !== 'string' || !answer.trim())
      || !question.accepted_answers.includes(question.answer)) {
      return res.status(400).json({ error: `Frage ${position} benötigt question, answer und accepted_answers mit answer.` });
    }
    if (question.type === 'mc' && (
      !Array.isArray(question.options)
      || question.options.length !== 4
      || question.options.some(option => typeof option !== 'string' || !option.trim())
      || new Set(question.options.map(option => option.trim().toLowerCase())).size !== 4
      || !question.options.some(option => option.trim() === question.answer.trim())
    )) {
      return res.status(400).json({ error: `MC-Frage ${position} muss vier eindeutige Optionen einschließlich der richtigen Antwort haben.` });
    }
    if (question.type === 'text' && question.options !== undefined) {
      return res.status(400).json({ error: `Freitextfrage ${position} darf keine options enthalten.` });
    }
    if (typeof question.explanation !== 'string'
      || typeof question.source !== 'string' || !question.source.trim()
      || typeof question.source_url !== 'string' || !/^https?:\/\//i.test(question.source_url)) {
      return res.status(400).json({ error: `Frage ${position} benötigt Quelle und eine gültige http(s)-Quellen-URL.` });
    }
    incomingIds.add(question.id);
    if (normalizedText) incomingTexts.add(normalizedText);
    acceptedQuestions.push(question);
  }

  if (acceptedQuestions.length > 0) {
    baseQuestions = [...baseQuestions, ...acceptedQuestions];
    writeJsonAtomic(QUESTIONS_FILE, baseQuestions);
    loadDataPool();
    broadcastState();
  }
  res.status(201).json({ ok: true, imported: acceptedQuestions.length, skipped, totalQuestions: allQuestions.length });
});

// --- REST-backed game action handlers ---
const server = http.createServer(app);

function registerSocketHandlers(socket) {
  socket.on('host:register', () => {
    socket.join('host');
    socket.emit('host:state', buildHostPayload());
  });

  socket.on('host:updateConfig', (cfg = {}) => {
    if (state.phase !== 'lobby') return;
    if (cfg.maxPlayers !== undefined) state.config.maxPlayers = Math.max(1, Math.min(20, parseInt(cfg.maxPlayers, 10) || 3));
    if (cfg.roundCount !== undefined) state.config.roundCount = Math.max(1, Math.min(500, parseInt(cfg.roundCount, 10) || 20));
    if (cfg.mode === 'sequential' || cfg.mode === 'board') state.config.mode = cfg.mode;
    if (['all', 'mc', 'text'].includes(cfg.questionTypeFilter)) state.config.questionTypeFilter = cfg.questionTypeFilter;
    if (typeof cfg.includeAudio === 'boolean') state.config.includeAudio = cfg.includeAudio;
    if (Array.isArray(cfg.selectedCategories)) {
      const valid = getAvailableCategories();
      const filtered = cfg.selectedCategories.filter(c => valid.includes(c));
      if (filtered.length > 0) state.config.selectedCategories = filtered;
    }
    broadcastState();
  });

  socket.on('host:removePlayer', (playerId) => removePlayerById(playerId, true));

  socket.on('host:toggleAbsent', (playerId) => {
    const p = state.players.find(x => x.id === playerId);
    if (!p) return;
    p.absent = !p.absent;
    if (state.players[state.activePlayerIndex]?.id === playerId && p.absent) {
      state.activePlayerIndex = pickNextActivePlayerIndex(state.activePlayerIndex);
    }
    broadcastState();
    if (state.phase === 'answering') checkAllSubmittedAndEvaluate();
  });

  socket.on('host:startGame', () => startNewGame(false));
  socket.on('host:startTestGame', () => startNewGame(true));

  socket.on('host:selectBoardCell', ({ category, difficulty } = {}) => {
    if (state.phase !== 'board') return;
    const q = pickNextRandomQuestion(category, difficulty);
    if (q) startQuestion(q);
  });

  socket.on('host:pickRandomQuestion', () => {
    if (state.phase !== 'board') return;
    const q = pickNextRandomQuestion();
    if (q) startQuestion(q);
  });

  socket.on('host:forceEvaluate', () => {
    if (state.phase === 'answering') beginEvaluation();
  });

  socket.on('host:setTeamVerdict', ({ playerId, correct, saveAlias } = {}) => {
    if (state.phase !== 'evaluating' || !state.evaluation || state.evaluation.finalized) return;
    const entry = state.evaluation.results[playerId];
    if (!entry || entry.submittedType !== 'answer' || entry.status === 'auto_correct') return;
    entry.status = correct ? 'team_correct' : 'team_wrong';
    entry.pointsAwarded = correct ? state.currentQuestion.points : 0;
    entry.saveAlias = Boolean(correct && saveAlias);

    const stillPending = Object.values(state.evaluation.results).some(r => r.status === 'pending_review');
    if (!stillPending) finalizeEvaluation();
    else broadcastState();
  });

  socket.on('host:finalizeAndNext', () => {
    if (state.phase !== 'evaluating') return;
    if (!state.evaluation.finalized) {
      const stillPending = Object.values(state.evaluation.results).some(r => r.status === 'pending_review');
      if (!stillPending) finalizeEvaluation();
      return;
    }
    advanceAfterQuestion();
  });

  socket.on('host:undo', () => performUndo());

  socket.on('host:returnLobby', () => {
    state.phase = 'lobby';
    state.isTestGame = false;
    state.currentQuestion = null;
    state.submissions = {};
    state.evaluation = null;
    broadcastState();
  });

  socket.on('host:resetUsed', () => {
    usedData = { usedIds: [], cyclesCompleted: 0, lastReset: new Date().toISOString() };
    saveUsed();
    broadcastNotice('Alle gespielten Fragen wurden zurückgesetzt.', 'info');
    broadcastState();
  });

  socket.on('host:reloadPool', () => {
    loadDataPool();
    broadcastNotice(`Fragenpool neu geladen (${allQuestions.length} Fragen).`, 'info');
    broadcastState();
  });

  // --- Player Events ---
  socket.on('player:reconnect', ({ playerId, clientVersion } = {}) => {
    const p = state.players.find(x => x.id === playerId);
    if (p) {
      p.socketId = socket.id;
      p.connected = true;
      p.lastSeenAt = Date.now();
      p.clientVersion = sanitizeVersion(clientVersion);
      socket.leave('unjoined');
      socket.join('players');
      socket.data.playerId = p.id;
      broadcastState();
    } else {
      socket.join('unjoined');
      socket.emit('player:state', buildPlayerPayload(null));
    }
  });

  socket.on('player:reportVersion', ({ clientVersion } = {}) => {
    const pid = socket.data.playerId;
    const p = state.players.find(x => x.id === pid);
    if (!p) return;
    p.clientVersion = sanitizeVersion(clientVersion);
    broadcastState();
  });

  socket.on('player:updateMaxPlayers', (value) => {
    if (!socket.data.playerId || !requireModerator(socket)) return;
    if (state.phase !== 'lobby') return;
    state.config.maxPlayers = Math.max(1, Math.min(20, parseInt(value, 10) || state.config.maxPlayers));
    broadcastState();
  });

  socket.on('player:updateConfig', (cfg = {}) => {
    if (!socket.data.playerId || !requireModerator(socket) || state.phase !== 'lobby') return;
    if (cfg.maxPlayers !== undefined) state.config.maxPlayers = Math.max(1, Math.min(20, parseInt(cfg.maxPlayers, 10) || state.config.maxPlayers));
    if (cfg.roundCount !== undefined) state.config.roundCount = Math.max(1, Math.min(500, parseInt(cfg.roundCount, 10) || state.config.roundCount));
    if (cfg.mode === 'sequential' || cfg.mode === 'board') state.config.mode = cfg.mode;
    if (['all', 'mc', 'text'].includes(cfg.questionTypeFilter)) state.config.questionTypeFilter = cfg.questionTypeFilter;
    if (typeof cfg.includeAudio === 'boolean') state.config.includeAudio = cfg.includeAudio;
    broadcastState();
  });

  socket.on('player:claimModerator', () => {
    const player = state.players.find(item => item.id === socket.data.playerId && item.connected);
    if (!player) return socket.emit('player:error', 'Tritt dem Spiel zuerst bei.');
    if (!(state.phase === 'lobby' || state.phase === 'summary' || state.moderatorAvailable)) {
      return socket.emit('player:error', 'Die Moderatorrolle kann erst vor der nächsten Runde übernommen werden.');
    }
    if (state.moderatorPlayerId && state.moderatorPlayerId !== player.id) {
      return socket.emit('player:error', 'Ein anderer Spieler ist bereits Moderator.');
    }
    state.moderatorPlayerId = player.id;
    state.moderatorAvailable = false;
    broadcastState();
  });

  socket.on('player:join', ({ name, playerId, clientVersion } = {}) => {
    const cleanName = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 24);
    if (!cleanName) return socket.emit('player:error', 'Bitte gib einen Namen ein.');
    const ver = sanitizeVersion(clientVersion);

    if (playerId) {
      const existingById = state.players.find(x => x.id === playerId);
      if (existingById) {
        existingById.name = cleanName;
        existingById.socketId = socket.id;
        existingById.connected = true;
        existingById.lastSeenAt = Date.now();
        existingById.clientVersion = ver;
        socket.leave('unjoined');
        socket.join('players');
        socket.data.playerId = existingById.id;
        broadcastState();
        return;
      }
    }

    const existingByName = state.players.find(x => x.name.toLowerCase() === cleanName.toLowerCase());
    if (existingByName && !existingByName.connected) {
      existingByName.socketId = socket.id;
      existingByName.connected = true;
      existingByName.lastSeenAt = Date.now();
      existingByName.clientVersion = ver;
      socket.leave('unjoined');
      socket.join('players');
      socket.data.playerId = existingByName.id;
      socket.emit('player:assignedId', existingByName.id);
      broadcastState();
      return;
    }
    if (existingByName) return socket.emit('player:error', 'Dieser Name ist bereits vergeben.');
    if (state.phase !== 'lobby') return socket.emit('player:error', 'Das Spiel läuft bereits.');

    const connectedCount = state.players.filter(p => p.connected).length;
    if (connectedCount >= state.config.maxPlayers) {
      return socket.emit('player:error', `Alle ${state.config.maxPlayers} Plätze sind bereits belegt.`);
    }

    const id = playerId || crypto.randomUUID();
    state.players.push({
      id, name: cleanName, score: 0, clientVersion: ver,
      roundStats: { answered: 0, correct: 0, autoCorrect: 0, teamCorrect: 0, wrong: 0, dontKnow: 0 },
      socketId: socket.id, connected: true, lastSeenAt: Date.now(), absent: false
    });
    socket.leave('unjoined');
    socket.join('players');
    socket.data.playerId = id;
    socket.emit('player:assignedId', id);
    broadcastState();
  });

  socket.on('player:leave', () => {
    const pid = socket.data.playerId;
    if (!pid) return;
    socket.data.playerId = null;
    socket.leave('players');
    socket.join('unjoined');
    removePlayerById(pid, false);
  });

  socket.on('player:submit', ({ type, value } = {}) => {
    const pid = socket.data.playerId;
    if (!pid || state.phase !== 'answering') return;
    const p = state.players.find(x => x.id === pid);
    if (!p || p.absent || state.submissions[pid]) return;

    if (type === 'dont_know') {
      state.submissions[pid] = { type: 'dont_know', value: '', timestamp: Date.now() };
    } else {
      const cleanVal = String(value || '').slice(0, 180);
      state.submissions[pid] = !cleanVal.trim()
        ? { type: 'dont_know', value: '', timestamp: Date.now() }
        : { type: 'answer', value: cleanVal, timestamp: Date.now() };
    }
    broadcastState();
    checkAllSubmittedAndEvaluate();
  });

  socket.on('player:vote', ({ targetPlayerId, verdict } = {}) => {
    const voterId = socket.data.playerId;
    if (!voterId || state.phase !== 'evaluating' || !state.evaluation || state.evaluation.finalized) return;
    if (verdict !== 'correct' && verdict !== 'wrong') return;
    const entry = state.evaluation.results[targetPlayerId];
    if (!needsTeamVote(entry, state.currentQuestion)) return;
    if (!entry.votes) entry.votes = {};
    entry.votes[voterId] = verdict;
    recalculateUnanimousVote(entry);
    broadcastState();
  });

  socket.on('player:startGame', () => { if (requireModerator(socket)) startNewGame(false); });
  socket.on('player:startTestGame', () => { if (requireModerator(socket)) startNewGame(true); });
  socket.on('player:selectBoardCell', ({ category, difficulty } = {}) => {
    if (!requireModerator(socket) || state.phase !== 'board') return;
    const q = pickNextRandomQuestion(category, difficulty);
    if (q) startQuestion(q);
  });
  socket.on('player:pickRandomQuestion', () => {
    if (!requireModerator(socket) || state.phase !== 'board') return;
    const q = pickNextRandomQuestion();
    if (q) startQuestion(q);
  });
  socket.on('player:forceEvaluate', () => {
    if (requireModerator(socket) && state.phase === 'answering') beginEvaluation();
  });
  socket.on('player:finalizeAndNext', () => {
    if (!requireModerator(socket) || state.phase !== 'evaluating') return;
    if (!state.evaluation.finalized) {
      const stillPending = Object.values(state.evaluation.results).some(r => r.status === 'pending_review');
      if (!stillPending) finalizeEvaluation();
      return;
    }
    advanceAfterQuestion();
  });
  socket.on('player:undo', () => { if (requireModerator(socket)) performUndo(); });
  socket.on('player:returnLobby', () => {
    if (!requireModerator(socket)) return;
    state.phase = 'lobby';
    state.moderatorPlayerId = null;
    state.moderatorAvailable = false;
    state.isTestGame = false;
    state.currentQuestion = null;
    state.submissions = {};
    state.evaluation = null;
    broadcastState();
  });

  socket.on('disconnect', () => {
    const pid = socket.data.playerId;
    if (pid) {
      const p = state.players.find(x => x.id === pid);
      if (p && p.socketId === socket.id) {
        p.connected = false;
        p.socketId = null;
        broadcastState();
        if (state.phase === 'answering') checkAllSubmittedAndEvaluate();
      }
    }
  });
}

function requireModerator(socket) {
  if (socket.data.playerId && socket.data.playerId === state.moderatorPlayerId) return true;
  socket.emit('player:error', 'Nur der Moderator darf das Quiz steuern.');
  return false;
}

function refreshPlayerConnections() {
  const now = Date.now();
  let changed = false;
  for (const player of state.players) {
    if (player.connected && player.lastSeenAt && now - player.lastSeenAt > 7000) {
      player.connected = false;
      player.socketId = null;
      changed = true;
    }
  }
  if (changed && state.phase === 'answering') checkAllSubmittedAndEvaluate();
}

app.get('/api/state', (req, res) => {
  setNoCacheHeaders(res);
  const role = req.query.role;
  const playerId = String(req.query.playerId || '');
  if (role !== 'host' && role !== 'player') {
    return res.status(400).json({ error: 'Ungültige Rolle.' });
  }

  if (role === 'player' && playerId) {
    const player = state.players.find(p => p.id === playerId);
    if (player) {
      player.connected = true;
      player.lastSeenAt = Date.now();
      if (req.query.clientId) player.socketId = String(req.query.clientId);
    }
  }
  refreshPlayerConnections();

  if (role === 'host') {
    const payload = buildHostPayload();
    state.notice = null;
    return res.json(payload);
  }
  res.json(buildPlayerPayload(playerId || null));
});

app.post('/api/action/:event', (req, res) => {
  const emitted = [];
  const callbacks = new Map();
  const body = req.body || {};
  const eventName = req.params.event;
  const playerEvents = new Set([
    'player:join', 'player:reconnect', 'player:reportVersion', 'player:updateMaxPlayers', 'player:updateConfig',
    'player:claimModerator', 'player:leave', 'player:submit', 'player:vote',
    'player:startGame', 'player:startTestGame', 'player:selectBoardCell',
    'player:pickRandomQuestion', 'player:forceEvaluate', 'player:finalizeAndNext',
    'player:undo', 'player:returnLobby'
  ]);
  const hostEvents = new Set(['player:returnLobby', 'host:returnLobby']);
  const isHostAction = body.role === 'host' && hostEvents.has(eventName);
  if (!isHostAction && (body.role !== 'player' || !playerEvents.has(eventName))) {
    return res.status(403).json({ error: 'Diese Aktion ist für die Browserrolle nicht freigegeben.' });
  }
  const moderatorEvents = new Set([
    'player:updateMaxPlayers', 'player:updateConfig', 'player:startGame', 'player:startTestGame',
    'player:selectBoardCell', 'player:pickRandomQuestion', 'player:forceEvaluate',
    'player:finalizeAndNext', 'player:undo', 'player:returnLobby'
  ]);
  if (!isHostAction && moderatorEvents.has(eventName) && body.playerId !== state.moderatorPlayerId) {
    return res.status(403).json({ error: 'Nur der Moderator darf das Quiz steuern.' });
  }
  if (!isHostAction && eventName !== 'player:join' && !body.playerId) {
    return res.status(400).json({ error: 'Spieler-ID fehlt.' });
  }
  const actionSocket = {
    id: String(body.clientId || crypto.randomUUID()),
    data: { playerId: body.playerId || null },
    on: (name, callback) => callbacks.set(name, callback),
    emit: (name, payload) => emitted.push({ event: name, data: payload }),
    join: () => {},
    leave: () => {}
  };
  registerSocketHandlers(actionSocket);

  const handler = callbacks.get(eventName);
  if (!handler) return res.status(404).json({ error: 'Unbekannte Aktion.' });

  try {
    handler(body.payload);
    const errorEvent = emitted.find(item => item.event === 'player:error');
    res.status(errorEvent ? 400 : 200).json({ events: emitted, error: errorEvent?.data });
  } catch (err) {
    console.error(`[REST] Aktion ${eventName} fehlgeschlagen:`, err);
    res.status(500).json({ error: 'Aktion konnte nicht ausgeführt werden.' });
  }
});

function startServer({ port = PORT, host = '0.0.0.0' } = {}) {
  server.listen(port, host, () => {
  const ip = getLocalIPv4();
  console.log('===============================================');
  console.log(` LAN-Quiz Server v${APP_VERSION} läuft!`);
  console.log(` Hauptseite (TV/Laptop): http://${ip}:${port}/`);
  console.log(` Spielerseite (Handys):  http://${ip}:${port}/play`);
  console.log('===============================================');
});
  return server;
}

if (require.main === module) startServer();

module.exports = { app, server, startServer };