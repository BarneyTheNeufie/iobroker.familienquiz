'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, test } = require('node:test');

const APP_VERSION = require('../package.json').version;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quizgame-rest-'));
fs.copyFileSync(path.join(__dirname, '..', 'data', 'questions.json'), path.join(dataDir, 'questions.json'));
fs.copyFileSync(path.join(__dirname, '..', 'data', 'audio_tracks.json'), path.join(dataDir, 'audio_tracks.json'));
process.env.QUIZ_DATA_DIR = dataDir;
process.env.QUIZ_AUDIO_DIR = path.join(dataDir, 'audio');
process.env.PUBLIC_HOST = '127.0.0.1';

const { server, startServer } = require('../server');
startServer({ port: 0, host: '127.0.0.1' });
const baseUrl = new Promise(resolve => server.once('listening', () => {
  resolve(`http://127.0.0.1:${server.address().port}`);
}));

after(async () => {
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function postAction(base, event, payload, playerId = null) {
  const response = await fetch(`${base}/api/action/${encodeURIComponent(event)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'player', clientId: 'test-client', playerId, payload })
  });
  return { response, body: await response.json() };
}

test('version and pre-join phone state expose the package version and question pool', async () => {
  const base = await baseUrl;
  const versionResponse = await fetch(`${base}/api/version`);
  const hostResponse = await fetch(`${base}/api/state?role=host`);
  const playerResponse = await fetch(`${base}/api/state?role=player`);
  const hostState = await hostResponse.json();
  const playerState = await playerResponse.json();

  assert.equal((await versionResponse.json()).version, APP_VERSION);
  assert.equal(hostState.appVersion, APP_VERSION);
  assert.equal(playerState.appVersion, APP_VERSION);
  assert.equal(playerState.joined, false);
  assert.equal(playerState.pool.totalQuestions, hostState.pool.totalQuestions);
  assert.ok(playerState.pool.totalEligible > 0);
  assert.ok(playerState.pool.totalRemaining <= playerState.pool.totalEligible);
});

test('REST client can join, configure player count, and remain in game after the first question', async () => {
  const base = await baseUrl;
  const hostResponse = await fetch(`${base}/api/state?role=host`);
  assert.equal(hostResponse.status, 200);
  assert.equal((await hostResponse.json()).phase, 'lobby');

  const join = await postAction(base, 'player:join', {
    name: 'REST-Test',
    playerId: null,
    clientVersion: APP_VERSION
  });
  assert.equal(join.response.status, 200);
  const playerId = join.body.events.find(event => event.event === 'player:assignedId').data;
  assert.ok(playerId);

  const secondJoin = await postAction(base, 'player:join', {
    name: 'REST-Test-Moderator',
    playerId: null,
    clientVersion: APP_VERSION
  });
  assert.equal(secondJoin.response.status, 200);
  const moderatorId = secondJoin.body.events.find(event => event.event === 'player:assignedId').data;

  const claim = await postAction(base, 'player:claimModerator', null, moderatorId);
  assert.equal(claim.response.status, 200);
  const blockedConfig = await postAction(base, 'player:updateConfig', { maxPlayers: 5 }, playerId);
  assert.equal(blockedConfig.response.status, 403);
  const rejectedClaim = await postAction(base, 'player:claimModerator', null, playerId);
  assert.equal(rejectedClaim.response.status, 400);
  const blockedStart = await postAction(base, 'player:startTestGame', null, playerId);
  assert.equal(blockedStart.response.status, 403);
  const isModerator = await fetch(`${base}/api/state?role=player&playerId=${moderatorId}&clientId=test-client`);
  assert.equal((await isModerator.json()).isModerator, true);

  const limit = await postAction(base, 'player:updateConfig', { maxPlayers: 4, roundCount: 5, mode: 'board' }, moderatorId);
  assert.equal(limit.response.status, 200);
  const configured = await fetch(`${base}/api/state?role=host`);
  const config = (await configured.json()).config;
  assert.equal(config.maxPlayers, 4);
  assert.equal(config.roundCount, 5);
  assert.equal(config.mode, 'sequential');

  const removedBoardAction = await postAction(base, 'player:selectBoardCell', { category: 'Musik', difficulty: 'leicht' }, moderatorId);
  assert.equal(removedBoardAction.response.status, 403);

  const normalStart = await postAction(base, 'player:startGame', null, moderatorId);
  assert.equal(normalStart.response.status, 200);
  for (let round = 0; round < 5; round++) {
    const answeringState = await fetch(`${base}/api/state?role=host`);
    const answering = await answeringState.json();
    assert.equal(answering.phase, 'answering');
    assert.equal(answering.targetRoundCount, 5);
    await postAction(base, 'player:submit', { type: 'dont_know' }, playerId);
    await postAction(base, 'player:submit', { type: 'dont_know' }, moderatorId);
    const evaluationState = await fetch(`${base}/api/state?role=host`);
    assert.equal((await evaluationState.json()).phase, 'evaluating');
    await postAction(base, 'player:finalizeAndNext', null, moderatorId);
  }
  const finishedGameResponse = await fetch(`${base}/api/state?role=host`);
  const finishedGame = await finishedGameResponse.json();
  assert.equal(finishedGame.phase, 'summary');
  assert.equal(finishedGame.questionsPlayed, 5);
  await postAction(base, 'player:returnLobby', null, moderatorId);
  const reclaim = await postAction(base, 'player:claimModerator', null, moderatorId);
  assert.equal(reclaim.response.status, 200);

  const start = await postAction(base, 'player:startTestGame', null, moderatorId);
  assert.equal(start.response.status, 200);
  const answering = await fetch(`${base}/api/state?role=player&playerId=${moderatorId}&clientId=test-client`);
  assert.equal((await answering.json()).phase, 'answering');
  const blockedImport = await fetch(`${base}/api/questions/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  });
  assert.equal(blockedImport.status, 409);

  await postAction(base, 'player:submit', { type: 'dont_know' }, playerId);
  await postAction(base, 'player:submit', { type: 'dont_know' }, moderatorId);
  const evaluation = await fetch(`${base}/api/state?role=player&playerId=${moderatorId}&clientId=test-client`);
  assert.equal((await evaluation.json()).phase, 'evaluating');

  await postAction(base, 'player:finalizeAndNext', null, moderatorId);
  const nextQuestion = await fetch(`${base}/api/state?role=player&playerId=${moderatorId}&clientId=test-client`);
  const nextState = await nextQuestion.json();
  assert.equal(nextState.joined, true);
  assert.equal(nextState.phase, 'answering');
  assert.equal(nextState.questionsPlayed, 1);
  const returnToLobby = await postAction(base, 'player:returnLobby', null, moderatorId);
  assert.equal(returnToLobby.response.status, 200);
});

test('REST question-pack import rejects invalid questions and merges a valid pack', async () => {
  const base = await baseUrl;
  const questionsFile = path.join(dataDir, 'questions.json');
  const questionsBefore = JSON.parse(fs.readFileSync(questionsFile, 'utf8'));
  const existingQuestionIds = new Set(questionsBefore.map(question => question.id));
  const poolBefore = await (await fetch(`${base}/api/pool`)).json();
  const invalid = await fetch(`${base}/api/questions/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ schemaVersion: 1, questions: [{ id: 'bad' }] })
  });
  assert.equal(invalid.status, 400);

  const pack = {
    schemaVersion: 1,
    questions: [{
      id: 'pack_music_0001',
      category: 'Musik',
      difficulty: 'leicht',
      points: 100,
      type: 'mc',
      question: 'Welche Frage gehört zum Testpaket?',
      answer: 'Antwort A',
      accepted_answers: ['Antwort A'],
      source: 'Testquelle',
      source_url: 'https://example.com/question',
      explanation: '',
      options: ['Antwort A', 'Antwort B', 'Antwort C', 'Antwort D']
    }]
  };
  const imported = await fetch(`${base}/api/questions/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(pack)
  });
  assert.equal(imported.status, 201);
  assert.equal((await imported.json()).imported, 1);
  const poolAfterImport = await (await fetch(`${base}/api/pool`)).json();
  assert.equal(poolAfterImport.totalEligible, poolBefore.totalEligible + 1);
  assert.equal(poolAfterImport.totalRemaining, poolBefore.totalRemaining + 1);
  const savedQuestions = JSON.parse(fs.readFileSync(questionsFile, 'utf8'));
  assert.equal(savedQuestions.length, questionsBefore.length + 1);
  const savedIds = new Set(savedQuestions.map(question => question.id));
  for (const id of existingQuestionIds) assert.ok(savedIds.has(id));
  assert.ok(savedIds.has('pack_music_0001'));

  const duplicate = await fetch(`${base}/api/questions/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(pack)
  });
  assert.equal(duplicate.status, 201);
  const poolAfterDuplicate = await (await fetch(`${base}/api/pool`)).json();
  assert.equal(poolAfterDuplicate.totalEligible, poolAfterImport.totalEligible);
  assert.equal(poolAfterDuplicate.totalRemaining, poolAfterImport.totalRemaining);
  assert.equal(JSON.parse(fs.readFileSync(questionsFile, 'utf8')).length, savedQuestions.length);
});
