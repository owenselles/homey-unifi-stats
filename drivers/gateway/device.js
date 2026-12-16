'use strict';

const Homey = require('homey');
const UnifiClient = require('../../lib/UnifiClient');

const TRAFFIC_EVERY_MS = 5 * 60 * 1000;
const CLIENTS_EVERY_MS = 2 * 60 * 1000;
const MAX_KNOWN = 5000;

class GatewayDevice extends Homey.Device {

  async onInit() {
    this.failures = 0;
    this.lastTraffic = 0;
    this.lastClients = 0;
    this.offlineSince = null;
    this.lastOfflineMin = 0;
    this.prevDownload = null;
    this.lastSpeedtestRun = null;
    this.createClient(this.getSettings());
    this.schedule();
    this.poll().catch(this.error);
  }

  createClient(settings) {
    if (this.client) this.client.destroy();
    this.client = new UnifiClient(settings);
  }

  schedule() {
    if (this.timer) this.homey.clearInterval(this.timer);
    const seconds = Math.max(10, Number(this.getSetting('interval')) || 30);
    this.timer = this.homey.setInterval(() => this.poll().catch(this.error), seconds * 1000);
  }

  async set(cap, value) {
    if (value === null || value === undefined || Number.isNaN(value)) return;
    if (!this.hasCapability(cap)) return;
    if (this.getCapabilityValue(cap) !== value) await this.setCapabilityValue(cap, value).catch(this.error);
  }

  async poll() {
    if (this.polling) return;
    this.polling = true;
    try {
      const s = await this.client.getStats();
      await this.set('wan_download', s.download);
      await this.set('wan_upload', s.upload);
      await this.set('alarm_generic', !s.online);
      await this.set('wan_latency', s.latency);
      await this.set('clients_wifi', s.wifiClients);
      await this.set('clients_wired', s.wiredClients);
      await this.set('speedtest_download', s.speedtestDown);
      await this.set('speedtest_upload', s.speedtestUp);

      await this.handleTriggers(s);

      if (Date.now() - this.lastClients > CLIENTS_EVERY_MS) {
        this.lastClients = Date.now();
        await this.checkNewClients().catch(err => this.log('Client list not available:', err.message));
      }

      if (Date.now() - this.lastTraffic > TRAFFIC_EVERY_MS) {
        this.lastTraffic = Date.now();
        try {
          const t = await this.client.getTrafficToday();
          const gb = b => Math.round((b / 1e9) * 100) / 100;
          await this.set('data_today_down', gb(t.rx));
          await this.set('data_today_up', gb(t.tx));
        } catch (err) {
          this.log('Traffic report not available:', err.message);
        }
      }

      this.failures = 0;
      if (!this.getAvailable()) await this.setAvailable();
    } catch (err) {
      this.failures += 1;
      this.error('Poll failed:', err.message);
      if (this.failures >= 3) await this.setUnavailable(err.message).catch(this.error);
    } finally {
      this.polling = false;
    }
  }

  async handleTriggers(s) {
    const now = Date.now();

    // Internet offline for X minutes
    if (!s.online) {
      if (!this.offlineSince) this.offlineSince = now;
      const min = (now - this.offlineSince) / 60000;
      await this.homey.flow.getDeviceTriggerCard('internet_offline_for')
        .trigger(this, {}, { prevMin: this.lastOfflineMin, min }).catch(this.error);
      this.lastOfflineMin = min;
    } else {
      this.offlineSince = null;
      this.lastOfflineMin = 0;
    }

    // Download crossed a threshold
    if (typeof s.download === 'number') {
      await this.homey.flow.getDeviceTriggerCard('download_above')
        .trigger(this, { download: s.download }, { prev: this.prevDownload, now: s.download }).catch(this.error);
      this.prevDownload = s.download;
    }

    // Speed test finished
    if (s.speedtestLastrun !== null) {
      if (this.lastSpeedtestRun !== null && s.speedtestLastrun !== this.lastSpeedtestRun) {
        await this.homey.flow.getDeviceTriggerCard('speedtest_completed').trigger(this, {
          download: s.speedtestDown || 0, upload: s.speedtestUp || 0, latency: s.latency || 0,
        }).catch(this.error);
      }
      this.lastSpeedtestRun = s.speedtestLastrun;
    }
  }

  async checkNewClients() {
    const clients = await this.client.getClients();
    const known = this.getStoreValue('knownMacs');
    const macs = clients.map(c => c.mac).filter(Boolean);
    if (!Array.isArray(known)) {
      // First run: remember everything that is already there, no triggers.
      await this.setStoreValue('knownMacs', macs.slice(-MAX_KNOWN));
      return;
    }
    const knownSet = new Set(known);
    const fresh = clients.filter(c => c.mac && !knownSet.has(c.mac));
    if (!fresh.length) return;
    const card = this.homey.flow.getDeviceTriggerCard('new_client');
    for (const c of fresh) {
      await card.trigger(this, {
        name: c.name || c.hostname || c.oui || c.mac,
        mac: c.mac,
        ip: c.ip || '',
        network: c.is_wired ? 'Wired' : (c.essid || 'WiFi'),
      }).catch(this.error);
      known.push(c.mac);
    }
    await this.setStoreValue('knownMacs', known.slice(-MAX_KNOWN));
  }

  async onSettings({ newSettings, changedKeys }) {
    const connectionKeys = ['host', 'port', 'username', 'password', 'site'];
    if (changedKeys.some(k => connectionKeys.includes(k))) {
      const test = new UnifiClient(newSettings);
      try {
        await test.getHealth();
      } finally {
        test.destroy();
      }
      this.createClient(newSettings);
    }
    if (changedKeys.includes('interval')) {
      this.homey.setTimeout(() => this.schedule(), 100);
    }
    this.homey.setTimeout(() => this.poll().catch(this.error), 500);
  }

  async onDeleted() {
    if (this.timer) this.homey.clearInterval(this.timer);
    if (this.client) this.client.destroy();
  }

  async onUninit() {
    await this.onDeleted();
  }

}

module.exports = GatewayDevice;
