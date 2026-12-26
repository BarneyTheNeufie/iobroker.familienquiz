'use strict';

const fs = require('fs');
const path = require('path');
const utils = require('@iobroker/adapter-core');

class QuizGame extends utils.Adapter {
  constructor(options) {
    super({ ...options, name: 'familienquiz' });
    this.httpServer = null;
    this.on('ready', () => this.onReady().catch(err => {
      this.log.error(`Quiz-Webserver konnte nicht gestartet werden: ${err.message}`);
      this.setState('info.connection', false, true);
    }));
    this.on('stateChange', (id, state) => this.onStateChange(id, state));
    this.on('unload', callback => this.onUnload(callback));
  }

  async onReady() {
    const dataDir = utils.getAbsoluteInstanceDataDir(this);
    const audioDir = path.join(dataDir, 'media', 'audio');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(audioDir, { recursive: true });

    for (const file of ['questions.json', 'audio_tracks.json']) {
      const target = path.join(dataDir, file);
      if (!fs.existsSync(target)) {
        fs.copyFileSync(path.join(__dirname, 'data', file), target);
      }
    }

    this.dataDir = dataDir;
    await this.setStateAsync('info.connection', false, true);
    await this.setStateAsync('info.url', '', true);
    await this.setStateAsync('control.enabled', false, true);
    this.subscribeStates('control.enabled');
  }

  async onStateChange(id, state) {
    if (id !== 'control.enabled' || !state || state.ack) return;
    const enabled = state.val === true;
    await this.setStateAsync('control.enabled', enabled, true);
    if (enabled) {
      try {
        await this.startQuizServer();
      } catch (err) {
        this.log.error(`Quiz-Webserver konnte nicht gestartet werden: ${err.message}`);
        await this.setStateAsync('control.enabled', false, true);
      }
    } else {
      await this.stopQuizServer();
    }
  }

  async startQuizServer() {
    if (this.httpServer && this.httpServer.listening) return;
    const categories = Array.isArray(this.config.selectedCategories) ? this.config.selectedCategories : [];
    process.env.QUIZ_DATA_DIR = this.dataDir;
    process.env.QUIZ_AUDIO_DIR = path.join(this.dataDir, 'media', 'audio');
    process.env.QUIZ_CATEGORIES = categories.join('|');
    process.env.PORT = String(Number(this.config.port) || 8096);
    if (this.config.publicHost) process.env.PUBLIC_HOST = this.config.publicHost;

    const { server, startServer } = require('./server');
    const port = Number(this.config.port) || 8096;
    await new Promise((resolve, reject) => {
      const onError = err => {
        server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      startServer({ port, host: this.config.host || '0.0.0.0' });
    });
    this.httpServer = server;
    const publicHost = this.config.publicHost || '127.0.0.1';
    await this.setStateAsync('info.url', `http://${publicHost}:${port}/`, true);
    await this.setStateAsync('info.connection', true, true);
    this.log.info(`Quiz-Webserver gestartet: http://${publicHost}:${port}/`);
  }

  async stopQuizServer() {
    if (this.httpServer && this.httpServer.listening) {
      await new Promise(resolve => this.httpServer.close(resolve));
    }
    this.httpServer = null;
    await this.setStateAsync('info.connection', false, true);
    await this.setStateAsync('info.url', '', true);
    this.log.info('Quiz-Webserver gestoppt; der Port ist freigegeben.');
  }

  async onUnload(callback) {
    try {
      this.unsubscribeStates('control.enabled');
      await this.stopQuizServer();
      await this.setStateAsync('control.enabled', false, true);
    } catch (err) {
      this.log.error(`Fehler beim Stoppen des Quiz-Webservers: ${err.message}`);
    } finally {
      callback();
    }
  }
}

if (require.main !== module) {
  module.exports = options => new QuizGame(options);
} else {
  new QuizGame();
}
