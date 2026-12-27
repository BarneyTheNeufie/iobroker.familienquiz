const HOST_VERSION = '1.3.1';
const SEASON_ORDER = ['winter', 'spring', 'summer', 'autumn'];
const SEASON_META = {
  winter: { label: '❄️ Winter' },
  spring: { label: '🌸 Frühling' },
  summer: { label: '☀️ Sommer' },
  autumn: { label: '🍂 Herbst' }
};
const SEASON_STORAGE_KEY = 'lan_quiz_season_override';

const socket = window.quizRest.createClient('host');
let currentState = null;
let audioClipTimer = null;
let lastLoadedAudioToken = null;
let expandedStatsPlayer = null;
let lastNoticeTimestamp = null;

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

function applySeasonTheme() {
  const override = localStorage.getItem(SEASON_STORAGE_KEY);
  const season = SEASON_META[override] ? override : detectSeason();
  document.body.dataset.season = season;
  const btn = el('seasonBtn');
  if (btn) {
    btn.textContent = SEASON_META[season].label;
    btn.title = override
      ? 'Manuelle Jahreszeit (Klicken zum Wechseln)'
      : 'Automatische Jahreszeit (Klicken zum Vorschau-Wechsel)';
  }
}

function setupTopbarExtras() {
  const brand = document.querySelector('.brand');
  if (brand && !el('hostVersionBadge')) {
    const badge = document.createElement('span');
    badge.id = 'hostVersionBadge';
    badge.className = 'badge accent version-badge';
    badge.textContent = `v${HOST_VERSION}`;
    brand.appendChild(badge);
  }

  const actions = document.querySelector('.topbar-actions');
  if (actions && !el('seasonBtn')) {
    const btn = document.createElement('button');
    btn.id = 'seasonBtn';
    btn.type = 'button';
    btn.className = 'btn-sm season-btn';
    btn.onclick = () => {
      const current = document.body.dataset.season || detectSeason();
      const override = localStorage.getItem(SEASON_STORAGE_KEY);
      if (!override) {
        const nextIdx = (SEASON_ORDER.indexOf(current) + 1) % SEASON_ORDER.length;
        localStorage.setItem(SEASON_STORAGE_KEY, SEASON_ORDER[nextIdx]);
      } else {
        const nextIdx = SEASON_ORDER.indexOf(override) + 1;
        if (nextIdx >= SEASON_ORDER.length) localStorage.removeItem(SEASON_STORAGE_KEY);
        else localStorage.setItem(SEASON_STORAGE_KEY, SEASON_ORDER[nextIdx]);
      }
      applySeasonTheme();
    };
    const statsBtn = el('btnStats');
    if (statsBtn) actions.insertBefore(btn, statsBtn);
    else actions.appendChild(btn);
  }

  applySeasonTheme();
}

function showNotice(notice) {
  const bar = el('noticeBar');
  if (!notice || !notice.text) {
    bar.classList.add('hidden');
    return;
  }
  bar.textContent = notice.text;
  bar.className = `notice-bar ${notice.level || 'info'}`;
}

async function loadQrCode() {
  try {
    const res = await fetch('/api/qr');
    const data = await res.json();
    if (data.dataUrl) el('qrImg').src = data.dataUrl;
    if (data.url) el('lanUrl').textContent = data.url;
  } catch (e) {
    console.error('QR load failed', e);
  }
}

function stopAudioClip() {
  const audio = el('audioPlayer');
  if (audioClipTimer) {
    clearTimeout(audioClipTimer);
    audioClipTimer = null;
  }
  audio.pause();
}

function playAudioSegment(startSec, durationSec, label) {
  const audio = el('audioPlayer');
  stopAudioClip();
  try { audio.currentTime = Math.max(0, Number(startSec) || 0); } catch (_) {}
  audio.play().then(() => {
    el('audioStatus').textContent = `${label} läuft (${durationSec}s)…`;
    audioClipTimer = setTimeout(() => {
      audio.pause();
      el('audioStatus').textContent = `${label} beendet.`;
    }, Math.max(1, Number(durationSec) || 20) * 1000);
  }).catch(() => {
    el('audioStatus').textContent = 'Bitte auf „Abspielen“ klicken.';
  });
}

function renderScoreStrip(st) {
  const strip = el('scoreStrip');
  const visiblePlayers = st.players.filter(p => p.connected);
  if (!visiblePlayers.length) {
    strip.classList.add('hidden');
    return;
  }
  strip.classList.remove('hidden');
  strip.innerHTML = visiblePlayers.map((p) => {
    const classes = ['player-chip'];
    if (p.isActive && st.phase !== 'lobby' && st.phase !== 'summary') classes.push('active');
    if (p.absent) classes.push('absent');

    let statusText = '';
    let statusClass = 'waiting';
    if (st.phase === 'answering') {
      if (p.subState === 'absent') { statusText = '⏸ Pausiert'; statusClass = 'absent'; }
      else if (p.subState === 'submitted') { statusText = '✅ Fertig'; statusClass = 'submitted'; }
      else if (p.subState === 'dont_know') { statusText = '🤷 k.A.'; statusClass = 'dont_know'; }
      else { statusText = '⌛ Tippt…'; statusClass = 'waiting'; }
    } else if (st.phase === 'lobby') {
      statusText = '🟢 Bereit';
      statusClass = 'submitted';
    } else if (st.phase === 'board' && p.isActive) {
      statusText = '👉 Wählt Frage';
      statusClass = 'submitted';
    } else {
      statusText = p.absent ? '⏸ Pausiert' : '🟢 Online';
      statusClass = p.absent ? 'absent' : 'waiting';
    }

    const rawVer = p.clientVersion || 'alt';
    const verText = rawVer === 'alt' ? 'alte App' : (rawVer.startsWith('v') ? rawVer : `v${rawVer}`);
    const verOutdated = st.appVersion && rawVer !== st.appVersion;

    const activeStar = (p.isActive && st.phase !== 'lobby' && st.phase !== 'summary') ? '⭐ ' : '';
    return `
      <div class="${classes.join(' ')}">
        <div class="player-info">
          <div class="player-name">${activeStar}${escapeHtml(p.name)}</div>
          <div class="chip-status ${statusClass}">${statusText}</div>
          <span class="chip-version ${verOutdated ? 'outdated' : ''}">${escapeHtml(verText)}</span>
        </div>
        <div class="player-right">
          <div class="player-score">${p.score}</div>
        </div>
      </div>
    `;
  }).join('');
}

function renderLobby(st) {
  el('cfgMaxPlayers').value = st.config.maxPlayers;
  el('cfgRoundCount').value = st.config.roundCount;
  el('cfgMode').value = st.config.mode;
  el('cfgTypeFilter').value = st.config.questionTypeFilter;
  el('cfgIncludeAudio').checked = st.config.includeAudio;
  el('audioPoolHint').textContent = st.pool.audioQuestions > 0
    ? `(${st.pool.audioQuestions} geladen)`
    : '(keine MP3s)';

  const catWrap = el('catChecks');
  const selected = new Set(st.config.selectedCategories);
  catWrap.innerHTML = st.pool.categories.map(cat => {
    const count = Object.values(st.pool.matrix[cat] || {}).reduce((s, d) => s + d.eligible, 0);
    return `
      <label class="cat-pill">
        <input type="checkbox" data-cat="${escapeHtml(cat)}" ${selected.has(cat) ? 'checked' : ''} />
        <span>${escapeHtml(cat)} <small style="color:var(--muted);">(${count})</small></span>
      </label>
    `;
  }).join('');
  catWrap.querySelectorAll('[data-cat]').forEach(cb => {
    cb.onchange = () => {
      const checked = Array.from(catWrap.querySelectorAll('[data-cat]:checked')).map(x => x.dataset.cat);
      if (checked.length === 0) { cb.checked = true; return; }
      socket.emit('host:updateConfig', { selectedCategories: checked });
    };
  });

  const playedPool = st.pool.totalEligible - st.pool.totalRemaining;
  el('poolSummary').innerHTML = `
    <strong>${playedPool}</strong> von <strong>${st.pool.totalEligible}</strong> Fragen gespielt ·
    <strong>${st.pool.totalRemaining}</strong> noch offen
  `;
  const onlineCount = st.players.filter(p => p.connected).length;
  el('lobbyPlayersBadge').textContent = `${onlineCount} / ${st.config.maxPlayers} Spieler verbunden`;
}

function renderBoard(st) {
  const active = st.players[st.activePlayerIndex];
  el('boardPrompt').textContent = active ? `👉 ${active.name} wählt Kategorie & Stufe` : 'Kategorie wählen';
  const grid = el('boardGrid');
  const diffs = [
    { key: 'leicht', label: 'Leicht', pts: 100 },
    { key: 'mittel', label: 'Mittel', pts: 200 },
    { key: 'schwer', label: 'Schwer', pts: 300 },
    { key: 'experte', label: 'Experte', pts: 400 }
  ];
  grid.innerHTML = st.config.selectedCategories.map(cat => {
    const m = st.pool.matrix[cat] || {};
    const btns = diffs.map(d => {
      const rem = m[d.key]?.remaining ?? 0;
      return `
        <button class="diff-btn" data-cat="${escapeHtml(cat)}" data-diff="${d.key}" ${rem === 0 ? 'disabled' : ''}>
          <span>${d.pts}</span>
          <small>${d.label} (${rem})</small>
        </button>
      `;
    }).join('');
    return `
      <div class="board-cat-card">
        <div class="board-cat-title">${escapeHtml(cat)}</div>
        <div class="diff-buttons">${btns}</div>
      </div>
    `;
  }).join('');

  grid.querySelectorAll('.diff-btn:not(:disabled)').forEach(btn => {
    btn.disabled = true;
  });
}

function renderQuestion(st) {
  const q = st.currentQuestion;
  if (!q) return;

  el('qCategory').textContent = q.category;
  el('qDifficulty').textContent = q.difficultyLabel;
  el('qPoints').textContent = `${q.points} Pkt.`;
  el('qTypeBadge').textContent = q.isAudio
    ? (q.options ? '🎧 Audio + Auswahl' : '🎧 Audio + Freitext')
    : (q.type === 'mc' ? 'Auswahl' : 'Freitext');
  el('qText').textContent = q.question;

  const audioBox = el('audioBox');
  if (q.isAudio && q.audioMeta) {
    audioBox.classList.remove('hidden');
    const audioEl = el('audioPlayer');
    if (lastLoadedAudioToken !== q.audioMeta.token) {
      lastLoadedAudioToken = q.audioMeta.token;
      audioEl.src = `/api/audio/${q.audioMeta.token}`;
      audioEl.load();
      el('audioStatus').textContent = 'Bereit.';
    }
    const hintBtn = el('btnPlayHint');
    if (q.audioMeta.hint_start_sec !== null && q.audioMeta.hint_start_sec !== undefined) {
      hintBtn.classList.remove('hidden');
      hintBtn.onclick = () => playAudioSegment(q.audioMeta.hint_start_sec, q.audioMeta.hint_duration_sec, 'Hinweis');
    } else {
      hintBtn.classList.add('hidden');
    }
    el('btnPlayClip').onclick = () => playAudioSegment(q.audioMeta.start_sec, q.audioMeta.duration_sec, 'Ausschnitt');
    el('btnStopAudio').onclick = () => { stopAudioClip(); el('audioStatus').textContent = 'Gestoppt.'; };
  } else {
    audioBox.classList.add('hidden');
    if (lastLoadedAudioToken) { stopAudioClip(); lastLoadedAudioToken = null; }
  }

  const mcBox = el('mcDisplay');
  const letters = ['A', 'B', 'C', 'D'];
  if (Array.isArray(q.options) && q.options.length === 4) {
    mcBox.classList.remove('hidden');
    mcBox.innerHTML = q.options.map((opt, idx) => {
      const isCorrect = st.phase === 'evaluating' && opt === q.answer;
      return `
        <div class="mc-tile ${isCorrect ? 'correct-reveal' : ''}">
          <span class="letter">${letters[idx]}</span>
          <span>${escapeHtml(opt)}</span>
        </div>
      `;
    }).join('');
  } else {
    mcBox.classList.add('hidden');
  }

  if (st.phase === 'answering') {
    el('answeringControls').classList.remove('hidden');
    el('evalSection').classList.add('hidden');
  } else {
    el('answeringControls').classList.add('hidden');
    el('evalSection').classList.remove('hidden');
    stopAudioClip();

    el('solAnswer').textContent = q.answer;
    el('solExplanation').textContent = q.explanation || '';
    if (q.source) {
      el('solSource').innerHTML = q.source_url
        ? `Quelle: <a href="${escapeHtml(q.source_url)}" target="_blank" rel="noopener">${escapeHtml(q.source)}</a>`
        : `Quelle: ${escapeHtml(q.source)}`;
    } else {
      el('solSource').textContent = '';
    }

    const ev = st.evaluation;
    const evalList = el('evalList');
    const reviewMap = {};
    for (const rv of (st.pendingReviews || [])) reviewMap[rv.playerId] = rv;

    evalList.innerHTML = st.players.filter(p => p.connected || (ev.results[p.id] && ev.results[p.id].submittedType !== 'absent')).map(p => {
      const r = ev.results[p.id];
      if (!r || r.status === 'absent') return '';

      let badgeHtml = '';
      const rv = reviewMap[p.id];

      if (r.status === 'auto_correct') badgeHtml = `<span class="badge ok">✅ Richtig (+${q.points})</span>`;
      else if (r.status === 'auto_wrong') badgeHtml = `<span class="badge bad">❌ Falsch (0)</span>`;
      else if (r.status === 'dont_know') badgeHtml = `<span class="badge bad">🤷 Weiß ich nicht (0)</span>`;
      else if (r.status === 'team_correct') badgeHtml = `<span class="badge ok">✅ Einstimmig Richtig (+${q.points})</span>`;
      else if (r.status === 'team_wrong') badgeHtml = `<span class="badge bad">❌ Falsch (0)</span>`;
      else if (r.status === 'pending_review') {
        const voteInfo = rv ? `${rv.yesCount}👍 / ${rv.noCount}👎 (${rv.yesCount + rv.noCount}/${rv.totalVoters})` : '';
        badgeHtml = `<span class="badge warn">📱 Abstimmung: ${voteInfo}</span>`;
      }

      return `
        <div class="eval-row status-${r.status}">
          <div class="eval-player">${escapeHtml(p.name)}</div>
          <div class="eval-answer">${r.submittedType === 'dont_know' ? '<em>Weiß ich nicht</em>' : escapeHtml(r.value)}</div>
          <div class="eval-controls">${badgeHtml}</div>
        </div>
      `;
    }).join('');

    const hasPending = Object.values(ev.results).some(r => r.status === 'pending_review');
    const nextBtn = el('btnFinalizeNext');
    if (!ev.finalized && hasPending) {
      nextBtn.classList.add('hidden');
    } else {
      nextBtn.classList.remove('hidden');
      nextBtn.disabled = false;
      nextBtn.textContent = st.questionsPlayed >= st.targetRoundCount
        ? '🏆 Zum Endergebnis →'
        : 'Nächste Frage →';
    }
  }
}

function renderSummary(st) {
  el('summaryTitle').textContent = st.isTestGame ? '🧪 Test-Quiz beendet!' : '🏆 Spielrunde beendet!';
  const sorted = [...st.players].filter(p => p.connected).sort((a, b) => b.score - a.score);
  const medals = ['🥇', '🥈', '🥉'];
  el('summaryRanking').innerHTML = sorted.map((p, idx) => {
    const rs = p.roundStats || {};
    const pct = rs.answered ? Math.round((rs.correct / rs.answered) * 100) : 0;
    return `
      <div class="eval-row" style="margin-bottom:10px; ${idx === 0 ? 'border-color:var(--gold);' : ''}">
        <div class="eval-player">${medals[idx] || `${idx + 1}.`} ${escapeHtml(p.name)}</div>
        <div style="color:var(--muted);">${rs.correct || 0}/${rs.answered || 0} richtig (${pct}%)</div>
        <div class="player-score">${p.score}</div>
      </div>
    `;
  }).join('');
  const pool = st.pool || {};
  const totalQ = Number(pool.totalQuestions ?? pool.total ?? 0);
  const usedQ = Number(pool.usedQuestions ?? pool.used ?? 0);
  const unusedQ = Math.max(0, totalQ - usedQ);
  const overview = el('summaryPoolOverview');
  if (overview && totalQ > 0) {
    overview.innerHTML = `<strong>Fragenkatalog:</strong> ${totalQ} gesamt · <span style="color:var(--ok);">${unusedQ} noch nie gefragt</span> · <span style="color:var(--muted);">${usedQ} bereits gespielt</span>`;
  }
}

function renderAll(st) {
  currentState = st;
  const verBadge = el('hostVersionBadge');
  if (verBadge) {
    if (st.appVersion && st.appVersion !== HOST_VERSION) {
      verBadge.className = 'badge warn version-badge';
      verBadge.textContent = `TV v${HOST_VERSION} / Server v${st.appVersion}`;
    } else {
      verBadge.className = 'badge accent version-badge';
      verBadge.textContent = `v${st.appVersion || HOST_VERSION}`;
    }
  }

  if (st.notice && st.notice.ts !== lastNoticeTimestamp) {
    lastNoticeTimestamp = st.notice.ts;
    showNotice(st.notice);
  }
  el('testModeBadge').classList.toggle('hidden', !st.isTestGame);

  const poolStatus = el('questionPoolStatus');
  const totalEligible = Number(st.pool?.totalEligible);
  const totalRemaining = Number(st.pool?.totalRemaining);
  if (Number.isFinite(totalEligible) && Number.isFinite(totalRemaining)) {
    const remaining = Math.max(0, Math.min(totalEligible, totalRemaining));
    poolStatus.textContent = `${remaining} Fragen verfügbar · ${totalEligible - remaining} gespielt`;
    poolStatus.title = `${totalEligible} Fragen in der aktuellen Auswahl`;
    poolStatus.classList.remove('hidden');
  }

  const prog = el('topProgress');
  if (st.phase === 'lobby') {
    prog.classList.add('hidden');
    el('btnLobby').classList.add('hidden');
    el('btnUndo').classList.add('hidden');
  } else {
    prog.classList.remove('hidden');
    prog.textContent = `Frage ${st.questionNumber} von ${st.targetRoundCount} · ${st.questionsRemaining} noch offen`;
    el('btnLobby').classList.remove('hidden');
    el('btnUndo').classList.toggle('hidden', !st.canUndo);
  }

  el('viewLobby').classList.toggle('hidden', st.phase !== 'lobby');
  el('viewBoard').classList.toggle('hidden', st.phase !== 'board');
  el('viewQuestion').classList.toggle('hidden', st.phase !== 'answering' && st.phase !== 'evaluating');
  el('viewSummary').classList.toggle('hidden', st.phase !== 'summary');

  renderScoreStrip(st);

  if (st.phase === 'lobby') renderLobby(st);
  else if (st.phase === 'board') renderBoard(st);
  else if (st.phase === 'answering' || st.phase === 'evaluating') renderQuestion(st);
  else if (st.phase === 'summary') renderSummary(st);
}

function renderStatsModal(stats) {
  const players = Object.values(stats.players || {}).sort((a, b) => b.totalScore - a.totalScore);
  const history = Array.isArray(stats.history) ? stats.history : [];

  if (!players.length) {
    el('statsContent').innerHTML = '<p style="color:var(--muted);">Noch keine abgeschlossenen Fragen in der Statistik.</p>';
    return;
  }

  const rows = players.map(p => {
    const pct = p.answered > 0 ? Math.round((p.correct / p.answered) * 100) : 0;
    const isOpen = expandedStatsPlayer === p.name;
    const userGames = history
      .map(h => {
        const res = (h.results || []).find(r => r.name === p.name);
        return res ? { id: h.id, date: h.date, mode: h.mode, questionCount: h.questionCount, res } : null;
      })
      .filter(Boolean);

    let detailRow = '';
    if (isOpen) {
      const gameItems = userGames.length
        ? userGames.map(g => {
            const dStr = g.date ? new Date(g.date).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
            const rs = g.res.roundStats || {};
            return `
              <div class="stats-game-row">
                <span><strong>${escapeHtml(dStr)}</strong> · ${g.questionCount || 0} Fragen · ${rs.correct || 0}/${rs.answered || 0} richtig</span>
                <span style="display:flex; align-items:center; gap:10px;">
                  <strong style="color:var(--gold);">${g.res.score} Pkt.</strong>
                  <button class="btn-bad btn-sm" data-del-game="${escapeHtml(g.id)}" data-del-game-player="${escapeHtml(p.name)}" title="Nur diesen Spiel-Eintrag löschen (Gesamtpunktzahl bleibt)">✖</button>
                </span>
              </div>
            `;
          }).join('')
        : '<div style="color:var(--muted); padding:6px 0;">Keine einzelnen abgeschlossenen Spiele gespeichert.</div>';

      detailRow = `
        <tr class="stats-detail-tr">
          <td colspan="8">
            <div style="font-size:0.9rem; color:var(--muted); margin-bottom:6px;">
              Letzte Spiele von <strong>${escapeHtml(p.name)}</strong> (Löschen entfernt nur den Eintrag, die Gesamtpunktzahl bleibt erhalten):
            </div>
            ${gameItems}
          </td>
        </tr>
      `;
    }

    return `
      <tr class="stats-player-row" data-toggle-player="${escapeHtml(p.name)}" style="cursor:pointer;">
        <td><strong>${isOpen ? '▾ ' : '▸ '}${escapeHtml(p.name)}</strong></td>
        <td>${p.gamesPlayed}</td>
        <td>${p.gamesWon}</td>
        <td style="color:var(--gold); font-weight:800;">${p.totalScore}</td>
        <td>${p.correct} / ${p.answered} (${pct}%)</td>
        <td>${p.autoCorrect} auto · ${p.teamCorrect} Team</td>
        <td>${p.wrong} falsch · ${p.dontKnow} k.A.</td>
        <td style="text-align:right;">
          <button class="btn-bad btn-sm" data-del-player="${escapeHtml(p.name)}" title="Benutzer komplett aus Statistik löschen">🗑️</button>
        </td>
      </tr>
      ${detailRow}
    `;
  }).join('');

  el('statsContent').innerHTML = `
    <p style="margin:0 0 12px; color:var(--muted); font-size:0.92rem;">
      Tipp: Klicke auf einen Namen, um die letzten Spiele anzuzeigen.
    </p>
    <table class="data-table">
      <thead>
        <tr>
          <th>Spieler</th><th>Spiele</th><th>Siege</th><th>Gesamtpunkte</th><th>Treffer</th><th>Davon</th><th>Nicht gewusst</th><th></th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;

  el('statsContent').querySelectorAll('[data-toggle-player]').forEach(row => {
    row.onclick = (e) => {
      if (e.target.closest('button')) return;
      const name = row.dataset.togglePlayer;
      expandedStatsPlayer = expandedStatsPlayer === name ? null : name;
      renderStatsModal(stats);
    };
  });

  el('statsContent').querySelectorAll('[data-del-player]').forEach(btn => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const name = btn.dataset.delPlayer;
      if (!confirm(`Benutzer „${name}“ wirklich komplett aus der Statistik löschen?`)) return;
      const res = await fetch(`/api/stats/player/${encodeURIComponent(name)}`, { method: 'DELETE' });
      const data = await res.json();
      if (expandedStatsPlayer === name) expandedStatsPlayer = null;
      if (data.stats) renderStatsModal(data.stats);
    };
  });

  el('statsContent').querySelectorAll('[data-del-game]').forEach(btn => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const gid = btn.dataset.delGame;
      const name = btn.dataset.delGamePlayer;
      if (!confirm('Dieses einzelne Spiel aus dem Verlauf löschen? (Gesamtpunktzahl bleibt erhalten)')) return;
      const res = await fetch(`/api/stats/history/${encodeURIComponent(gid)}/player/${encodeURIComponent(name)}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.stats) renderStatsModal(data.stats);
    };
  });
}

async function openStatsModal() {
  el('statsModal').classList.remove('hidden');
  const res = await fetch('/api/stats');
  const stats = await res.json();
  renderStatsModal(stats);
}

setupTopbarExtras();
if (new URLSearchParams(window.location.search).get('import') === 'questions') {
  el('questionPackInstructionsModal').classList.remove('hidden');
}

el('btnUndo').classList.add('hidden');
el('btnLobby').classList.add('hidden');
document.querySelector('.tv-setup-card').classList.add('hidden');
el('btnRandomFromBoard').classList.add('hidden');
el('btnForceEval').classList.add('hidden');
el('btnFinalizeNext').classList.add('hidden');
el('btnRestartSame').parentElement.classList.add('hidden');

el('btnChooseQuestionPack').onclick = () => el('questionPackInput').click();
el('btnCloseQuestionPackInstructions').onclick = () => {
  el('questionPackInstructionsModal').classList.add('hidden');
};

el('questionPackInput').addEventListener('change', async (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  el('questionPackInstructionsModal').classList.add('hidden');
  try {
    const pack = JSON.parse(await file.text());
    const response = await fetch('/api/questions/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pack)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
    const skippedInfo = result.skipped ? ` (${result.skipped} Duplikat${result.skipped === 1 ? '' : 'e'} übersprungen)` : '';
    showNotice({ text: `${result.imported} Fragen importiert${skippedInfo}.`, level: 'info', ts: Date.now() });
    await renderAll(await (await fetch('/api/state?role=host', { cache: 'no-store' })).json());
  } catch (error) {
    showNotice({ text: `Fragenpaket nicht importiert: ${error.message}`, level: 'error', ts: Date.now() });
  } finally {
    event.target.value = '';
  }
});

el('cfgMaxPlayers').onchange = (e) => socket.emit('host:updateConfig', { maxPlayers: e.target.value });
el('cfgRoundCount').onchange = (e) => socket.emit('host:updateConfig', { roundCount: e.target.value });
el('cfgMode').onchange = (e) => socket.emit('host:updateConfig', { mode: e.target.value });
el('cfgTypeFilter').onchange = (e) => socket.emit('host:updateConfig', { questionTypeFilter: e.target.value });
el('cfgIncludeAudio').onchange = (e) => socket.emit('host:updateConfig', { includeAudio: e.target.checked });

el('btnCatsAll').onclick = () => {
  if (currentState) socket.emit('host:updateConfig', { selectedCategories: currentState.pool.categories });
};
el('btnReloadPool').onclick = () => socket.emit('host:reloadPool');
el('btnResetUsed').onclick = () => {
  if (confirm('Wirklich alle bisher gespielten Fragen zurücksetzen?')) socket.emit('host:resetUsed');
};
el('btnStartGame').onclick = () => socket.emit('host:startGame');
el('btnTestGame').onclick = () => socket.emit('host:startTestGame');
el('btnSummaryTest').onclick = () => socket.emit('host:startTestGame');
el('btnRestartSame').onclick = () => socket.emit('host:startGame');
el('btnRandomFromBoard').onclick = () => socket.emit('host:pickRandomQuestion');
el('btnForceEval').onclick = () => socket.emit('host:forceEvaluate');
el('btnFinalizeNext').onclick = () => socket.emit('host:finalizeAndNext');
el('btnUndo').onclick = () => socket.emit('host:undo');
el('btnLobby').onclick = () => {
  if (confirm('Aktuelle Runde abbrechen und zur Lobby zurückkehren?')) socket.emit('host:returnLobby');
};
el('btnSummaryLobby').onclick = () => socket.emit('host:returnLobby');
el('btnStats').onclick = openStatsModal;
el('btnSummaryStats').onclick = openStatsModal;
el('btnCloseStats').onclick = () => el('statsModal').classList.add('hidden');
el('btnFullscreen').onclick = () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
  else document.exitFullscreen?.();
};

socket.on('host:state', renderAll);
socket.on('host:notice', showNotice);
socket.on('error', (message) => showNotice({ text: message, level: 'error' }));
socket.on('connect', () => {
  loadQrCode();
});