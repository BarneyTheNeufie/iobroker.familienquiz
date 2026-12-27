const socket = window.quizRest.createClient('player', () => playerId);
const STORAGE_KEY = 'lan_quiz_player_id';
let playerId = localStorage.getItem(STORAGE_KEY) || null;
let currentQId = null;
let appVersion = null;
let reportedAppVersion = null;

const el = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function detectSeason() {
  const m = new Date().getMonth();
  if (m === 11 || m === 0 || m === 1) return 'winter';
  if (m >= 2 && m <= 4) return 'spring';
  if (m >= 5 && m <= 7) return 'summer';
  return 'autumn';
}

document.body.dataset.season = detectSeason();

function showError(msg) {
  const box = el('pError');
  if (!msg) { box.classList.add('hidden'); return; }
  box.textContent = msg;
  box.classList.remove('hidden');
}

function hideAllViews() {
  [
    'pViewJoin', 'pViewLobby', 'pViewBoard', 'pViewWait',
    'pViewAnswer', 'pViewSubmitted', 'pViewEval', 'pViewSummary'
  ].forEach(id => el(id).classList.add('hidden'));
}

function renderPlayer(data) {
  if (data.appVersion) appVersion = data.appVersion;
  if (data.joined && appVersion && reportedAppVersion !== appVersion) {
    reportedAppVersion = appVersion;
    socket.emit('player:reportVersion', { clientVersion: appVersion });
  }

  const poolStatus = el('pPoolStatus');
  const totalEligible = Number(data.pool?.totalEligible);
  const totalRemaining = Number(data.pool?.totalRemaining);
  if (Number.isFinite(totalEligible) && Number.isFinite(totalRemaining)) {
    const remaining = Math.max(0, Math.min(totalEligible, totalRemaining));
    poolStatus.textContent = `${remaining} Fragen verfügbar · ${totalEligible - remaining} gespielt`;
    poolStatus.classList.remove('hidden');
  } else {
    poolStatus.classList.add('hidden');
  }

  const versionSuffix = appVersion ? ` · v${appVersion}` : '';
  showError('');
  hideAllViews();

  el('pTestBadge').classList.toggle('hidden', !data.isTestGame);

  if (!data.joined) {
    if (playerId) {
      localStorage.removeItem(STORAGE_KEY);
      playerId = null;
    }
    el('pNameHeader').textContent = 'Familienquiz';
    el('pSubHeader').textContent = data.phase === 'lobby'
      ? `Plätze: ${data.playerCount} / ${data.maxPlayers}${versionSuffix}`
      : `Spiel läuft${versionSuffix}`;
    el('pScoreHeader').classList.add('hidden');
    el('pBtnLeave').classList.add('hidden');
    el('pViewJoin').classList.remove('hidden');
    return;
  }

  const p = data.player;
  el('pNameHeader').textContent = (p.isActive ? '⭐ ' : '') + p.name;
  el('pBtnLeave').classList.remove('hidden');

  if (data.phase === 'answering' || data.phase === 'evaluating' || data.phase === 'board') {
    el('pSubHeader').textContent = `Frage ${data.questionNumber} von ${data.roundCount} · ${data.questionsRemaining} offen${versionSuffix}`;
  } else if (data.phase === 'lobby') {
    el('pSubHeader').textContent = `Lobby: ${data.playerCount}/${data.maxPlayers} Spieler${versionSuffix}`;
  } else {
    el('pSubHeader').textContent = `${p.absent ? 'Pause' : 'Beendet'}${versionSuffix}`;
  }

  el('pScoreHeader').textContent = `${p.score} Pkt.`;
  el('pScoreHeader').classList.remove('hidden');

  if (p.absent && (data.phase === 'answering' || data.phase === 'board')) {
    el('pWaitIcon').textContent = '⏸';
    el('pWaitTitle').textContent = 'Du bist pausiert';
    el('pWaitText').textContent = 'Sobald du wieder aktiviert wirst, spielst du weiter.';
    el('pViewWait').classList.remove('hidden');
    return;
  }

  if (data.phase === 'lobby') {
    el('pLobbyTitle').textContent = `Hallo ${p.name}!`;
    el('pLobbyText').textContent = `${data.playerCount} von ${data.maxPlayers} Spielerplätzen belegt · ${data.pool?.totalRemaining ?? 0} Fragen verfügbar.`;
    el('pMaxPlayers').value = String(data.maxPlayers);
    el('pRoundCount').value = String(data.roundCount);
    el('pGameMode').value = data.mode;
    el('pQuestionType').value = data.questionTypeFilter;
    el('pIncludeAudio').checked = data.includeAudio;
    el('pModeratorStatus').textContent = data.isModerator
      ? 'Du bist Moderator. Lege Spielerzahl und Spieloptionen fest und starte danach das Quiz.'
      : data.moderatorName
        ? `Moderator: ${data.moderatorName}. Spielerzahl und Spieloptionen werden von dieser Person festgelegt.`
        : 'Sind alle Spieler angemeldet? Bestimmt jetzt: Wer übernimmt die Moderation?';
    el('pBtnClaimModerator').classList.toggle('hidden', !data.canClaimModerator || data.isModerator);
    el('pModeratorControls').classList.toggle('hidden', !data.isModerator);
    el('pViewLobby').classList.remove('hidden');
    return;
  }

  if (data.phase === 'board') {
    if (!data.isModerator) {
      el('pWaitIcon').textContent = '🎤';
      el('pWaitTitle').textContent = 'Moderator wählt eine Frage';
      el('pWaitText').textContent = 'Die Kategorienauswahl wird vom Moderator gesteuert.';
      el('pViewWait').classList.remove('hidden');
      return;
    }
    el('pBoardTitle').textContent = p.isActive ? '👉 Du bist dran – wähle!' : `${data.activePlayerName} wählt`;
    const diffs = [
      { key: 'leicht', pts: 100 }, { key: 'mittel', pts: 200 },
      { key: 'schwer', pts: 300 }, { key: 'experte', pts: 400 }
    ];
    const grid = el('pBoardGrid');
    grid.innerHTML = (data.pool?.categories || []).map(cat => {
      const m = (data.pool.matrix || {})[cat] || {};
      const btns = diffs.map(d => {
        const rem = m[d.key]?.remaining ?? 0;
        return `<button class="btn-sm p-diff-btn" data-cat="${escapeHtml(cat)}" data-diff="${d.key}" ${rem === 0 ? 'disabled' : ''}>${d.pts}</button>`;
      }).join('');
      return `<div class="p-board-cat"><div class="p-board-cat-name">${escapeHtml(cat)}</div><div class="p-diff-row">${btns}</div></div>`;
    }).join('');
    grid.querySelectorAll('.p-diff-btn:not(:disabled)').forEach(btn => {
      btn.onclick = () => socket.emit('player:selectBoardCell', { category: btn.dataset.cat, difficulty: btn.dataset.diff });
    });
    el('pViewBoard').classList.remove('hidden');
    return;
  }

  if (data.phase === 'answering' && data.currentQuestion) {
    el('pBtnForceEval').classList.toggle('hidden', !data.isModerator);
    el('pBtnWaitForceEval').classList.toggle('hidden', !data.isModerator);
    if (data.mySubmission) {
      el('pSubEcho').textContent = data.mySubmission.type === 'dont_know'
        ? '„Weiß ich nicht“ gewählt'
        : `Deine Antwort: ${data.mySubmission.value}`;
      el('pViewSubmitted').classList.remove('hidden');
      return;
    }

    const q = data.currentQuestion;
    el('pQCat').textContent = q.category;
    el('pQPts').textContent = `${q.points} Pkt.`;
    el('pQText').textContent = q.question;
    el('pAudioHint').classList.toggle('hidden', !q.isAudio);

    const mcBox = el('pMcBox');
    const txtBox = el('pTextBox');
    if (Array.isArray(q.options) && q.options.length === 4) {
      mcBox.classList.remove('hidden');
      txtBox.classList.add('hidden');
      const letters = ['A', 'B', 'C', 'D'];
      mcBox.innerHTML = q.options.map((opt, idx) => `
        <button class="p-mc-btn" data-opt="${escapeHtml(opt)}">
          <span class="p-mc-letter">${letters[idx]}</span>
          <span>${escapeHtml(opt)}</span>
        </button>
      `).join('');
      mcBox.querySelectorAll('[data-opt]').forEach(btn => {
        btn.onclick = () => socket.emit('player:submit', { type: 'answer', value: btn.dataset.opt });
      });
    } else {
      mcBox.classList.add('hidden');
      txtBox.classList.remove('hidden');
      if (currentQId !== q.id) { el('pAnswerInput').value = ''; currentQId = q.id; }
    }

    el('pViewAnswer').classList.remove('hidden');
    return;
  }

  if (data.phase === 'evaluating' && data.currentQuestion) {
    const ev = data.myEvaluation;
    const badge = el('pEvalBadge');
    let label = 'Wird ausgewertet…';
    badge.className = 'badge warn';
    if (ev) {
      if (ev.status === 'auto_correct' || ev.status === 'team_correct') { label = '✅ Richtig!'; badge.className = 'badge ok'; }
      else if (ev.status === 'pending_review') { label = '⏳ Abstimmung…'; badge.className = 'badge warn'; }
      else if (ev.status === 'dont_know') { label = '🤷 Weiß ich nicht'; badge.className = 'badge bad'; }
      else if (ev.status === 'absent') { label = '⏸ Pausiert'; badge.className = 'badge'; }
      else { label = '❌ Falsch'; badge.className = 'badge bad'; }
    }
    badge.textContent = label;
    el('pEvalCorrect').textContent = data.currentQuestion.answer;
    el('pEvalMine').textContent = data.mySubmission?.type === 'answer' ? `Deine Eingabe: „${data.mySubmission.value}“` : '';
    el('pEvalPoints').textContent = ev ? `+${ev.pointsAwarded} Punkte` : '';

    const reviews = data.pendingReviews || [];
    const voteBox = el('pVoteBox');
    const voteList = el('pVoteList');
    if (!data.evaluationFinalized && reviews.length > 0) {
      voteBox.classList.remove('hidden');
      voteList.innerHTML = reviews.map(r => {
        const myVote = r.votes ? r.votes[p.id] : null;
        let stateTxt = `${r.yesCount}👍 / ${r.noCount}👎 (${r.yesCount + r.noCount}/${r.totalVoters})`;
        if (r.status === 'team_correct') stateTxt = '✅ Richtig';
        else if (r.status === 'team_wrong') stateTxt = '❌ Falsch';

        return `
          <div class="p-vote-card status-${r.status}">
            <div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap;">
              <strong>${escapeHtml(r.name)}: „${escapeHtml(r.value)}“</strong>
              <span style="color:var(--muted);">${stateTxt}</span>
            </div>
            <div class="p-action-row">
              <button class="btn-lg ${myVote === 'correct' ? 'btn-ok' : ''}" data-vote="correct" data-target="${r.playerId}">✅ Richtig</button>
              <button class="btn-lg ${myVote === 'wrong' ? 'btn-bad' : ''}" data-vote="wrong" data-target="${r.playerId}">❌ Falsch</button>
            </div>
          </div>
        `;
      }).join('');

      voteList.querySelectorAll('[data-vote]').forEach(btn => {
        btn.onclick = () => socket.emit('player:vote', { targetPlayerId: btn.dataset.target, verdict: btn.dataset.vote });
      });
    } else {
      voteBox.classList.add('hidden');
    }

    const nextBtn = el('pBtnFinalizeNext');
    if (!data.isModerator || (!data.evaluationFinalized && data.hasPending)) {
      nextBtn.classList.add('hidden');
    } else {
      nextBtn.classList.remove('hidden');
      nextBtn.disabled = false;
      nextBtn.textContent = data.questionsPlayed >= data.roundCount
        ? '🏆 Zum Endstand →'
        : 'Nächste Frage →';
    }
    el('pBtnUndo').classList.toggle('hidden', !data.canUndo || !data.isModerator);
    el('pBtnEvalLobby').classList.toggle('hidden', !data.isModerator);

    el('pViewEval').classList.remove('hidden');
    return;
  }

  if (data.phase === 'summary') {
    el('pSummaryTitle').textContent = data.isTestGame ? '🧪 Test-Quiz beendet' : '🏆 Endstand';
    const medals = ['🥇', '🥈', '🥉'];
    el('pLeaderboard').innerHTML = (data.leaderboard || []).map((row, idx) => `
      <div class="p-rank-row">
        <span>${medals[idx] || `${idx + 1}.`} ${escapeHtml(row.name)}</span>
        <span style="color:var(--gold);">${row.score} Pkt.</span>
      </div>
    `).join('');
    el('pSummaryModeratorStatus').textContent = data.isModerator
      ? 'Du steuerst die nächste Runde.'
      : data.moderatorName
        ? `Moderator: ${data.moderatorName}`
        : 'Für eine weitere Runde zuerst die Moderatorrolle übernehmen.';
    el('pBtnSummaryClaimModerator').classList.toggle('hidden', !data.canClaimModerator || data.isModerator);
    el('pSummaryModeratorControls').classList.toggle('hidden', !data.isModerator);
    el('pViewSummary').classList.remove('hidden');
  }
}

el('pBtnJoin').onclick = () => socket.emit('player:join', {
  name: el('pNameInput').value.trim(),
  playerId,
  clientVersion: appVersion || 'unbekannt'
});
el('pNameInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') el('pBtnJoin').click(); });

el('pBtnLeave').onclick = () => {
  if (confirm('Spiel wirklich verlassen?')) {
    socket.emit('player:leave');
    localStorage.removeItem(STORAGE_KEY);
    playerId = null;
  }
};

el('pBtnStartGame').onclick = () => socket.emit('player:startGame');
el('pBtnTestGame').onclick = () => socket.emit('player:startTestGame');
el('pBtnClaimModerator').onclick = () => socket.emit('player:claimModerator');
el('pBtnSummaryClaimModerator').onclick = () => socket.emit('player:claimModerator');
el('pMaxPlayers').onchange = (e) => socket.emit('player:updateConfig', { maxPlayers: e.target.value });
el('pRoundCount').onchange = (e) => socket.emit('player:updateConfig', { roundCount: e.target.value });
el('pGameMode').onchange = (e) => socket.emit('player:updateConfig', { mode: e.target.value });
el('pQuestionType').onchange = (e) => socket.emit('player:updateConfig', { questionTypeFilter: e.target.value });
el('pIncludeAudio').onchange = (e) => socket.emit('player:updateConfig', { includeAudio: e.target.checked });
el('pBtnRandomBoard').onclick = () => socket.emit('player:pickRandomQuestion');
el('pBtnBoardLobby').onclick = () => socket.emit('player:returnLobby');
el('pBtnForceEval').onclick = () => socket.emit('player:forceEvaluate');
el('pBtnWaitForceEval').onclick = () => socket.emit('player:forceEvaluate');
el('pBtnFinalizeNext').onclick = () => socket.emit('player:finalizeAndNext');
el('pBtnUndo').onclick = () => socket.emit('player:undo');
el('pBtnEvalLobby').onclick = () => { if (confirm('Zur Lobby zurückkehren?')) socket.emit('player:returnLobby'); };
el('pBtnRestartSame').onclick = () => socket.emit('player:startGame');
el('pBtnSummaryTest').onclick = () => socket.emit('player:startTestGame');
el('pBtnSummaryLobby').onclick = () => socket.emit('player:returnLobby');

el('pBtnSendText').onclick = () => {
  const val = el('pAnswerInput').value;
  if (!val.trim()) return showError('Bitte eine Antwort eintippen – oder „Weiß ich nicht“ anklicken.');
  socket.emit('player:submit', { type: 'answer', value: val });
};
el('pAnswerInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') el('pBtnSendText').click(); });
el('pBtnDontKnow').onclick = () => socket.emit('player:submit', { type: 'dont_know' });

socket.on('player:assignedId', (id) => { playerId = id; localStorage.setItem(STORAGE_KEY, id); });
socket.on('player:state', renderPlayer);
socket.on('player:error', showError);
socket.on('error', showError);
socket.on('player:kicked', () => { localStorage.removeItem(STORAGE_KEY); playerId = null; showError('Du wurdest aus der Lobby entfernt.'); });
socket.on('connect', () => {
  if (!playerId) return;
  const clientVersion = appVersion || 'unbekannt';
  socket.emit('player:reconnect', { playerId, clientVersion });
  socket.emit('player:reportVersion', { clientVersion });
});